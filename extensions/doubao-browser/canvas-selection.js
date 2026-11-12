import { VIDEO_PAGE, entryURL, sessionURL } from './core.js'
import { advanceCanvasCreation, canvasPending, resumeCanvasCreation } from './canvas-creation.js'
import { preparationCodes } from './preparation-errors.js'
import { RECOVERY_LIMIT_MS, transientPageCodes } from './automatic-recovery.js'

// A task owns its preparation, not the remote canvas. Completed canvases can be
// reused by later tasks after checking access in the currently logged-in page.
export function canvasURL(raw) {
  const url = sessionURL(raw)
  return url && /^\/chat\/\d+$/.test(new URL(url).pathname) ? url : ''
}
function recheckCreatedCanvas(saved, jobId, now) {
  const url = canvasURL(saved?.sessionURL)
  if (!canvasPending(saved) || !saved.selectIntent || !url) return null
  // The previous creation has an identified session, even if its UI check
  // paused. Verify that exact canvas afresh; neither inherit the old pause nor
  // discover/create a replacement. Keep the original consequential intents.
  return { ...saved, jobId, phase: 'checking', pinnedURL: url, preferredURL: url, candidates: [url], checkedURLs: [], historyChecked: true,
    errorCode: '', errorStep: '', recovery: null, probeOpened: false, probeRetries: 0, probeRetryAt: 0, probeStartedAt: now,
    probeTabId: undefined, probeCandidateURL: undefined }
}

export function resumeCanvasPreparation(saved, jobId, now = Date.now()) {
  if (!saved?.errorCode) return saved
  return recheckCreatedCanvas(saved, jobId, now) || resumeCanvasCreation(saved, jobId, now)
}

export function startCanvasPreparation(jobId, saved, preferredURL, id) {
  if (saved?.jobId === jobId) return saved
  if (canvasPending(saved) && saved.selectIntent) {
    const identified = recheckCreatedCanvas(saved, jobId)
    if (identified) return { ...identified, recoveredCreation: true }
    // Finish/reconcile the existing creation instead of starting another one.
    return { ...saved, jobId, recoveredCreation: true, ...(saved.errorCode === 'canvas_stopped' ? { errorCode: '' } : {}) }
  }
  return { id, jobId, phase: 'discovering', preferredURL: canvasURL(preferredURL ?? saved?.sessionURL) }
}

export function startPinnedCanvasPreparation(job, saved, id) {
  const url = canvasURL(job.target?.canvasUrl)
  if (!url || !job.target?.nodeId) throw new Error('uncertain')
  if (saved?.jobId === job.id && saved.pinnedURL === url) return saved
  if (saved?.jobId === job.id && saved.phase === 'ready' && saved.sessionURL === url) return { ...saved, pinnedURL: url }
  return { id, jobId: job.id, phase: 'checking', pinnedURL: url, preferredURL: url, candidates: [url], checkedURLs: [], historyChecked: true }
}
const discoveryPhases = new Set(['discovering', 'checking', 'history'])
const usableTab = tab => tab && (entryURL(tab.url) || canvasURL(tab.url))

export async function advanceCanvasPreparation(initial, io) {
  // 就绪记录只证明曾打开过；同一任务准备期间也可能关掉面板或刷新标签页。
  // 此时固定原画布重新核验，不能进入新建分支，也不丢弃原视频节点检查点。
  if (initial.phase === 'ready' && !initial.errorCode) {
    const url = canvasURL(initial.sessionURL)
    if (!url) { const state = { ...initial, errorCode: 'canvas_uncertain', errorStep: 'check-existing-canvas' }; await io.save(state); return state }
    initial = { ...initial, phase: 'checking', pinnedURL: url, candidates: [url], checkedURLs: [], historyChecked: true, probeOpened: false, probeStartedAt: io.now() }
  }
  if (!discoveryPhases.has(initial.phase)) return advanceCanvasCreation(initial, io)
  let state = initial
  const save = async patch => { state = { ...state, ...patch }; await io.save(state); return state }
  const attention = (code = 'page_changed') => save({ errorCode: code, errorStep: 'check-existing-canvas' })
  const timedOut = () => state.probeStartedAt != null && io.now() - state.probeStartedAt >= RECOVERY_LIMIT_MS
  const retry = async code => {
    if (!transientPageCodes.has(code) || timedOut()) return attention(code)
    const attempts = (state.probeRetries || 0) + 1
    return save({ probeStartedAt: state.probeStartedAt ?? io.now(), probeRetries: attempts, probeRetryAt: io.now() + Math.min(1000 * 2 ** Math.min(attempts - 1, 4), 10000) })
  }
  if (state.errorCode) return state
  if (state.probeRetryAt > io.now() && !timedOut()) return state
  try {
    if (state.phase === 'discovering') {
      const tabs = (await io.listTabs()).filter(usableTab)
      const urls = [...new Set([state.preferredURL, ...tabs.slice().sort((a, b) => Number(b.active) - Number(a.active)).map(tab => canvasURL(tab.url))].filter(Boolean))]
      const historyTab = tabs.find(tab => entryURL(tab.url)) || tabs[0]
      return save({ phase: 'checking', candidates: urls, checkedURLs: [], historyTabId: historyTab?.id, probeStartedAt: io.now(), probeOpened: false })
    }
    if (state.phase === 'checking') {
      const candidate = state.candidates?.[0]
      if (!candidate) {
        if (state.pinnedURL) return attention('uncertain')
        if (!state.historyChecked) return save({ phase: 'history', probeStartedAt: io.now() })
        // Only completed, negative inspections reach creation. Network failures,
        // login challenges and unknown layouts never mean "no canvas".
        return save({ phase: 'opening', tabId: null, initialURL: '', sessionURL: '', reused: false, probeStartedAt: undefined })
      }
      if (state.probeStartedAt == null) await save({ probeStartedAt: io.now() })
      let tab = (await io.listTabs()).filter(usableTab).find(tab => tab.url === candidate)
      const probe = state.probeTabId ? await io.getTab(state.probeTabId) : null
      if (!tab && probe && state.probeCandidateURL === candidate) tab = probe
      if (!tab) {
        tab = usableTab(probe) ? await io.navigateProbe(probe.id, candidate) : await io.createTab(candidate)
        return save({ tabId: tab.id, probeTabId: tab.id, probeCandidateURL: candidate, probeStartedAt: io.now() })
      }
      if (tab.status !== 'complete') return timedOut() ? attention() : state
      await save({ tabId: tab.id })
      const result = await io.call(tab.id, 'probe-canvas', { sessionURL: candidate, knownCanvas: candidate === state.preferredURL || candidate === state.pinnedURL })
      if (result.reason) await save({ reason: result.reason })
      if (!result.ok) return retry(result.code)
      if (result.ready) {
        if (canvasURL(result.sessionURL) !== candidate) return attention('canvas_uncertain')
        return save({ phase: 'ready', sessionURL: candidate, reused: true, completedAt: io.now(), errorCode: '', reason: '', probeRetries: 0, probeRetryAt: 0 })
      }
      if (result.unavailable || result.notCanvas) {
        if (io.canDiscardCanvas ? !await io.canDiscardCanvas(candidate) : state.pinnedURL) return attention('uncertain')
        // 仅已确认完成的历史创建可以随失效缓存退出；未知创建仍由上方守卫保留。
        const completed = state.completedAt ? { sessionURL: '', selectIntent: false, submitIntent: false, openIntent: false, completedAt: undefined, draft: undefined, recovery: null } : {}
        return save({ ...completed, ...(state.pinnedURL ? { historyChecked: false } : {}), pinnedURL: undefined, candidates: state.candidates.slice(1), checkedURLs: [...state.checkedURLs, candidate], ...(result.unavailable && state.historyTabId === tab.id ? { historyTabId: undefined } : {}), probeOpened: false, probeStartedAt: io.now(), probeRetries: 0, probeRetryAt: 0 })
      }
      if (timedOut()) return attention()
      // Opening an existing artifact is idempotent. A lost reply or delayed
      // mount must not permanently disable this operation; probe before retry.
      if (result.openCanvas && (!state.probeOpened || io.now() - (state.probeOpenedAt ?? state.probeStartedAt) >= 5000)) {
        await save({ probeOpened: true, probeOpenedAt: io.now() })
        const opened = await io.call(tab.id, 'open-existing-canvas', { sessionURL: candidate, entryId: result.entryId })
        if (!opened.ok) return retry(opened.code)
      }
      return state
    }
    let tab = state.historyTabId ? await io.getTab(state.historyTabId) : null
    if (!usableTab(tab)) {
      tab = await io.createTab(VIDEO_PAGE)
      return save({ historyTabId: tab.id, probeStartedAt: io.now() })
    }
    if (tab.status !== 'complete') return timedOut() ? attention() : state
    const found = await io.call(tab.id, 'discover-canvases', {})
    if (!found.ok) return retry(found.code)
    if (!found.ready) return timedOut() ? attention() : state
    const urls = [...new Set((found.urls || []).map(canvasURL).filter(Boolean))].filter(url => !state.checkedURLs.includes(url))
    return save({ phase: 'checking', candidates: urls, historyChecked: true, probeStartedAt: io.now(), probeOpened: false, probeRetries: 0, probeRetryAt: 0 })
  } catch (error) {
    if (error?.message === 'page_connection') await save({ reason: 'page_connection_timeout' })
    return retry(preparationCodes.has(error?.message) ? error.message : 'page_connection')
  }
}

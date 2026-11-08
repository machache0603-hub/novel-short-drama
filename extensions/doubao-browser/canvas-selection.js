import { VIDEO_PAGE, entryURL, sessionURL } from './core.js'
import { advanceCanvasCreation, canvasPending } from './canvas-creation.js'
import { preparationCodes } from './preparation-errors.js'

// A task owns its preparation, not the remote canvas. Completed canvases can be
// reused by later tasks after checking access in the currently logged-in page.
export function canvasURL(raw) {
  const url = sessionURL(raw)
  return url && /^\/chat\/\d+$/.test(new URL(url).pathname) ? url : ''
}
export function startCanvasPreparation(jobId, saved, preferredURL, id) {
  if (saved?.jobId === jobId) return saved
  if (canvasPending(saved) && saved.selectIntent) {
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
  const timedOut = () => state.probeStartedAt != null && io.now() - state.probeStartedAt > 45000
  if (state.errorCode) return state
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
      if (!result.ok) return attention(result.code)
      if (result.ready) {
        if (canvasURL(result.sessionURL) !== candidate) return attention('canvas_uncertain')
        return save({ phase: 'ready', sessionURL: candidate, reused: true, completedAt: io.now(), errorCode: '' })
      }
      if (result.unavailable || result.notCanvas) {
        if (state.pinnedURL) return attention('uncertain')
        return save({ candidates: state.candidates.slice(1), checkedURLs: [...state.checkedURLs, candidate], ...(result.unavailable && state.historyTabId === tab.id ? { historyTabId: undefined } : {}), probeOpened: false, probeStartedAt: io.now() })
      }
      if (timedOut()) return attention()
      if (result.openCanvas && !state.probeOpened) {
        await save({ probeOpened: true })
        const opened = await io.call(tab.id, 'open-existing-canvas', { sessionURL: candidate, entryId: result.entryId })
        if (!opened.ok) return attention(opened.code)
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
    if (!found.ok) return attention(found.code)
    if (!found.ready) return timedOut() ? attention() : state
    const urls = [...new Set((found.urls || []).map(canvasURL).filter(Boolean))].filter(url => !state.checkedURLs.includes(url))
    return save({ phase: 'checking', candidates: urls, historyChecked: true, probeStartedAt: io.now(), probeOpened: false })
  } catch (error) {
    return attention(preparationCodes.has(error?.message) ? error.message : 'page_changed')
  }
}

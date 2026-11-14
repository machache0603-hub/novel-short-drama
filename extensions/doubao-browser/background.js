import { VIDEO_PAGE, actionFor, entryURL, legacyVideoPage, mediaOrigin, sessionURL, siteOrigin, submissionStarted } from './core.js'
import { pageStructure } from './diagnostics.js'
import { canvasPending } from './canvas-creation.js'
import { advanceCanvasPreparation, startCanvasPreparation, startPinnedCanvasPreparation, resumeCanvasPreparation } from './canvas-selection.js'
import { canvasCacheUpdate, preferredCanvas } from './canvas-cache.js'
import { canvasSessionPage } from './canvas-session-page.js'
import { installPageRuntime } from './page-runtime.js'
import { advanceVideoPreparation } from './video-pipeline.js'
import { activateTaskTab, prepareTaskTab } from './task-tab.js'
import { preparationTabs, createExecutionTab, executionTabs, retryExecutionWindow, pageReply } from './task-window.js'
import { preparationCodes, preparationFailure, preparationError, localPreparationCodes } from './preparation-errors.js'
import { referenceRequest } from './reference-client.js'
import { inspectTransfer, startTransfer, transferRequest } from './video-transfer-client.js'
import { sameTransfer, transferDelivery, transferFailure, TRANSFER_TARGET } from './video-transfer-state.js'
import { advanceBatchReferences } from './reference-batch.js'
import { mergeReferenceTimings } from './reference-timings.js'
import { directReferencePage } from './direct-reference-page.js'
import { nativeReferencePage } from './native-reference-page.js'
import { canWatchProgress, validProgressSignal } from './progress-watch.js'
import { videoRetryPage } from './retry-node-page.js'
import { nextRecovery, recoveryDelay } from './automatic-recovery.js'
import { switchCheckpoint, pruneBatchCheckpoints } from './batch-checkpoints.js'
import { videoNodePage } from './video-node-page.js'
import { batchPage } from './batch-page.js'
import { holdsSubmit, holdFresh, retryCodes, submitGroup, syncRetry } from './batch-control.js'
import { preparationJobs, preparationScopes, runPreparationWindow } from './preparation-window.js'
import { installNativeVideoRuntime } from './native-video-runtime.js'
import { nativeVideoPage } from './native-video-page.js'
import { nodePageBatch } from './node-page-batch.js'
import { createBatchReader } from './batch-reader.js'
import { canvasReadinessPage, canvasRefreshSafetyPage, verifyCanvasReadiness } from './canvas-readiness.js'
import { createCanvasRecovery, canvasEntries } from './canvas-recovery.js'
import { canvasReason, canvasDiagnostic } from './canvas-diagnostics.js'

const batchReader = createBatchReader(
  (config, job) => api(config, `/jobs/${encodeURIComponent(job.id)}/batch`, {}, 'GET', job),
  (config, job) => api(config, `/jobs/${encodeURIComponent(job.id)}`, {}, 'GET', job),
)

let working = false
let canvasTimer
let progressPending = false
let stoppedWatchKey = ''
const preparationActiveJobs = new Map()
const storage = chrome.storage.local
const canvasRecovery = createCanvasRecovery(storage, {
  getTab: id => chrome.tabs.get(id),
  reload: id => chrome.tabs.reload(id),
  readJob: async job => {
    const { config } = await storage.get(['config'])
    return api(config, `/jobs/${encodeURIComponent(job.id)}`, {}, 'GET', job)
  },
  inspect: async (tabId, payload) => {
    const replies = await pageReply(chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: canvasRefreshSafetyPage, args: [payload] }), 5000)
    return replies?.[0]?.result
  },
})
function pageScript(options) {
  const name = options.func?.name, command = options.args?.[0]
  const read = !options.func || ['installPageRuntime', 'installNativeVideoRuntime', 'canvasSessionPage', 'canvasReadinessPage', 'pageStructure'].includes(name)
    || name === 'videoNodePage' && ['inspect', 'plan-node'].includes(command)
    || name === 'nativeVideoPage' && ['inspect', 'verify-native-draft'].includes(command)
    || name === 'nativeReferencePage' && ['find-image', 'plan-image', 'verify-reference', 'verify-prompt', 'check-draft'].includes(command)
    || name === 'videoRetryPage' && command === 'verify'
  return canvasRecovery.track(options.target.tabId, read ? 'read' : 'write', () => chrome.scripting.executeScript(options))
}
function pageMessage(tabId, message) {
  const read = ['probe-canvas', 'discover-canvases', 'observe-canvas', 'observe', 'check-canvas', 'check-reference', 'verify', 'verify-name', 'read-name', 'recover-node'].includes(message.command)
  return canvasRecovery.track(tabId, read ? 'read' : 'write', () => chrome.tabs.sendMessage(tabId, message))
}
void storage.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
const saveLocal = local => storage.set({ local })
const primaryScope = { read: () => storage.get(['local', 'canvasCreation', 'canvasURL']), set: value => storage.set(value), save: saveLocal }
async function jobCheckpoint(job) {
  const snapshot = await storage.get(['local', 'currentJob', 'batchCheckpoints'])
  if (snapshot.currentJob?.id === job.id && (snapshot.currentJob.attempt || 0) === (job.attempt || 0)) return { local: snapshot.local, job: snapshot.currentJob }
  const saved = snapshot.batchCheckpoints?.[`${job.id}:${job.attempt || 0}`]
  return { local: saved?.local, job: preparationActiveJobs.get(`${job.id}:${job.attempt || 0}`) }
}
const api = async (config, path, body = {}, method = 'POST', job) => {
  const response = await fetch(`${config.origin}/api/browser-video${path}`, { method, credentials: 'omit', headers: { 'Content-Type': 'application/json', 'X-Browser-Pool-Version': '1', 'X-Browser-Review-Retry-Version': '1', 'X-Browser-Native-References-Version': '1', 'X-Browser-Batch-Version': '2', 'X-Browser-Prepare-Window': '3', ...(job?.pool ? { 'X-Browser-Job-Attempt': String(job.attempt) } : {}), ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}) }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20000) })
  const envelope = await response.json()
  if (!response.ok || envelope.code !== 0) { const error = new Error(envelope.message || '网站连接失败'); error.code = envelope.code; throw error }
  return envelope.data
}
const report = (config, job, phase, extra = {}) => api(config, `/jobs/${encodeURIComponent(job.id)}/events`, { phase, ...extra }, 'POST', job)
const preparePageRuntime = tabId => pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: installPageRuntime }))
const usesNativeDraft = job => job?.batch?.layout === true && job.referenceMode === 'canvas-v1' && !job.retryOf
async function prepareNativeVideoRuntime(tabId) {
  await preparePageRuntime(tabId)
  await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: installNativeVideoRuntime }))
}
const groupedNodes = nodePageBatch(async (tabId, command, payload) => {
  await preparePageRuntime(tabId)
  const result = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: videoNodePage, args: [command, payload] }))
  return result?.[0]?.result
})
const canvasProbes = new Map()
async function canvasCall(job, tabId, command, payload) {
  if (command !== 'probe-canvas') return canvasCallOnce(job, tabId, command, payload)
  const key = JSON.stringify([tabId, payload.sessionURL, !!payload.knownCanvas])
  if (!canvasProbes.has(key)) canvasProbes.set(key, canvasCallOnce(job, tabId, command, payload).finally(() => canvasProbes.delete(key)))
  return canvasProbes.get(key)
}
async function canvasCallOnce(job, tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (!entryURL(tab.url) && !sessionURL(tab.url)) throw new Error('page_changed')
  if (command !== 'probe-canvas') await prepareTaskTab(tab, job)
  await pageReply(pageScript({ target: { tabId }, files: ['canvas-adapter.js'] }))
  let inspected
  if (command === 'probe-canvas') {
    inspected = await pageReply(pageMessage(tabId, { channel: 'mojian-canvas', command, payload: { ...payload, inspectOnly: true } }))
    if (!inspected.ok || inspected.unavailable) return inspected
    if (!inspected.ready) await prepareTaskTab(tab, job)
  }
  const result = inspected?.ready ? inspected : await pageReply(pageMessage(tabId, { channel: 'mojian-canvas', command, payload }))
  const readinessURL = command === 'probe-canvas' ? payload.sessionURL : command === 'observe-canvas' && result.ready ? result.sessionURL : ''
  if (readinessURL && result.ok && !result.unavailable && !result.notCanvas) {
    return verifyCanvasReadiness(result, readinessURL, {
      runtime: async sessionURL => {
        await prepareNativeVideoRuntime(tabId)
        const replies = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: canvasReadinessPage, args: [{ sessionURL }] }))
        return replies?.[0]?.result
      },
      session: async args => {
        const replies = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: canvasSessionPage, args: [args] }))
        return replies?.[0]?.result
      },
    })
  }
  return result
}
async function canvasStep(config, job, scope = primaryScope) {
  if (!job?.id) throw new Error('请从网站视频任务块发送任务')
  const { canvasCreation: storedCanvas, canvasURL, local } = await scope.read()
  const saved = job.pool && storedCanvas?.attempt !== job.attempt ? null : storedCanvas
  const revision = job.canvasCache?.revision || 0
  // A different worker may have changed this connection's cache. Restart only
  // discovery, never discard an unconfirmed creation intent. A lost response to
  // our own successful save is recognized by the already verified session URL.
  const changed = saved?.jobId === job.id && saved.cacheRevision !== undefined && saved.cacheRevision !== revision
  const ownSave = saved?.phase === 'ready' && saved.sessionURL === job.canvasCache?.url
  const ownsNode = local?.jobId === job.id && (!job.pool || local.attempt === job.attempt) && (local.canvasNodeId || local.nodeCreateIntent)
  const reset = changed && !ownSave && !ownsNode && !(canvasPending(saved) && saved.selectIntent)
  const target = job.target || (ownsNode && local.canvasNodeId ? { nodeId: local.canvasNodeId, canvasUrl: local.canvasSessionURL } : null)
  const initial = target ? startPinnedCanvasPreparation({ ...job, target }, saved, crypto.randomUUID()) : startCanvasPreparation(job.id, reset ? null : saved, preferredCanvas(job, canvasURL), crypto.randomUUID())
  if (job.pool) initial.attempt = job.attempt
  if (initial.cacheRevision === undefined || initial.jobId !== saved?.jobId || ownSave) initial.cacheRevision = revision
  await scope.set({ canvasCreation: initial })
  let tabs
  try { tabs = await preparationTabs(job, initial, local) }
  catch (error) {
    const state = { ...initial, errorCode: preparationCodes.has(error.message) ? error.message : 'execution_window', errorStep: 'execution-window' }
    await scope.set({ canvasCreation: state })
    return state
  }
  const state = await advanceCanvasPreparation(initial, {
    now: Date.now,
    save: canvasCreation => scope.set({ canvasCreation }),
    ...tabs,
    call: (tabId, command, payload) => canvasCall(job, tabId, command, payload),
    canDiscardCanvas: async url => {
      const snapshot = await storage.get(['currentJob', 'local', 'canvasCreation', 'batchCheckpoints'])
      if (job.target || ownsNode || canvasPending(saved) && saved?.selectIntent && !saved.completedAt) return false
      if (canvasEntries(snapshot).some(e => (e.job.deviceId || '') === (job.deviceId || '') &&
        (e.local.canvasSessionURL || e.job.target?.canvasUrl || e.job.canvasCache?.url) === url &&
        (e.local.canvasNodeId || e.local.nodeCreateIntent || e.local.intent || e.job.target || e.job.submissionStarted || e.canvasCreation?.selectIntent && !e.canvasCreation.completedAt))) return false
      if (job.batch) {
        const batch = await api(config, `/jobs/${encodeURIComponent(job.id)}/batch`, {}, 'GET', job)
        if (!Array.isArray(batch?.jobs) || batch.jobs.some(j => j.deviceId === job.deviceId && (j.target || j.submissionStarted || j.sessionUrl))) return false
      }
      return true
    },
  })
  const update = canvasCacheUpdate(job, state)
  if (update) {
    // Persist before advancing the video task. A failed response is retried on
    // the next claim against the current revision, without recreating a canvas.
    const cache = await api(config, '/canvas', update, 'PUT', job)
    await scope.set({ currentJob: { ...job, canvasCache: cache }, canvasURL: cache.url, canvasCreation: { ...state, cacheRevision: cache.revision } })
  }
  if (state.phase === 'ready') await scope.set({ canvasURL: state.sessionURL })
  return state
}
async function tabCall(tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (!entryURL(tab.url) && !sessionURL(tab.url)) throw new Error('任务页面已关闭或切换')
  await pageReply(pageScript({ target: { tabId }, files: ['adapter.js'] }))
  return pageReply(pageMessage(tabId, { channel: 'mojian-video', command, payload }))
}
async function nodeCall(tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (tab.url !== payload.canvasURL || !sessionURL(tab.url)) throw new Error('page_changed')
  if (usesNativeDraft(payload.job)) {
    if (['plan-node', 'create-planned-node', 'recover-planned-node'].includes(command)) return groupedNodes(tabId, command, payload)
    if (command === 'check-canvas') {
      await preparePageRuntime(tabId)
      const result = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: videoNodePage, args: ['inspect', payload] }))
      return result?.[0]?.result
    }
    if (['configure', 'prepare-native-draft', 'verify-native-draft', 'check-reference'].includes(command)) {
      const { local } = await jobCheckpoint(payload.job)
      if (local?.jobId !== payload.job.id || local.canvasNodeId !== payload.nodeId || local.canvasSessionURL !== payload.canvasURL || (local.attempt || 0) !== (payload.job.attempt || 0)) throw preparationError('uncertain', command)
      const bound = { ...payload, nativeDraft: true, bindings: local.nativeReferences || [] }
      if (command === 'check-reference') return nativeReferenceCall(tabId, 'verify-reference', bound)
      await prepareNativeVideoRuntime(tabId)
      const result = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: nativeVideoPage, args: [command, bound] }))
      return result?.[0]?.result
    }
  }
  if (['plan-node', 'create-planned-node', 'recover-planned-node'].includes(command)) {
    await preparePageRuntime(tabId)
    const result = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: videoNodePage, args: [command, payload] }))
    return result?.[0]?.result
  }
  if (!['observe', 'watch-progress', 'unwatch-progress', 'recover-node', 'stage-reference', 'append-reference', 'check-reference'].includes(command)) await prepareTaskTab(tab, payload.job)
  await pageReply(pageScript({ target: { tabId }, files: ['video-node-adapter.js'] }))
  if (payload.job?.referenceMode === 'canvas-v1' && ['prepare-prompt', 'check-reference'].includes(command)) {
    if (command === 'prepare-prompt') {
      const ready = await pageReply(pageMessage(tabId, { channel: 'mojian-video-node-v1', command: 'prepare-native', payload }))
      if (!ready?.ok) return ready
    }
    const { local } = await jobCheckpoint(payload.job)
    if (local?.jobId !== payload.job.id || local.canvasNodeId !== payload.nodeId || local.canvasSessionURL !== payload.canvasURL || (local.attempt || 0) !== (payload.job.attempt || 0)) throw preparationError('uncertain', command)
    return nativeReferenceCall(tabId, command === 'check-reference' ? 'verify-reference' : command, { ...payload, bindings: local.nativeReferences || [] })
  }
  return pageReply(pageMessage(tabId, { channel: 'mojian-video-node-v1', command, payload }), command === 'upload-reference' ? 120000 : 45000)
}
async function nativeReferenceCall(tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (tab.url !== payload.canvasURL || !sessionURL(tab.url)) throw preparationError('page_changed', 'direct-bind')
  if (usesNativeDraft(payload.job)) { payload = { ...payload, nativeDraft: true }; await prepareNativeVideoRuntime(tabId) }
  else await preparePageRuntime(tabId)
  const result = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: nativeReferencePage, args: [command, payload] }), 45000)
  return result?.[0]?.result
}
async function verifyNativeReferences(message, sender) {
  const snapshot = await storage.get(['currentJob'])
  const candidate = [...preparationActiveJobs.values()].find(j => j.id === message.jobId) || (snapshot.currentJob?.id === message.jobId ? snapshot.currentJob : null)
  if (!candidate) return { ok: false, code: 'uncertain' }
  const { local, job } = await jobCheckpoint(candidate)
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || sender.tab.id !== local?.tabId || sender.url !== local.canvasSessionURL || job?.referenceMode !== 'canvas-v1' || job.id !== local.jobId || message.jobId !== job.id || message.nodeId !== local.canvasNodeId || message.canvasURL !== local.canvasSessionURL || (job.attempt || 0) !== (local.attempt || 0) || !['preparing', 'submitting'].includes(job.phase)) return { ok: false, code: 'uncertain' }
  return nativeReferenceCall(sender.tab.id, message.checkDraft && job.batch ? 'check-draft' : 'verify-prompt', { job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL, bindings: local.nativeReferences || [] })
}
async function directReferenceCall(tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (tab.url !== payload.canvasURL || !sessionURL(tab.url)) throw preparationError('page_changed', `direct-${command}`, payload.index + 1)
  if (usesNativeDraft(payload.job)) { payload = { ...payload, nativeDraft: true }; await prepareNativeVideoRuntime(tabId) }
  else await preparePageRuntime(tabId)
  const results = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: directReferencePage, args: [command, payload] }), 120000)
  return results[0]?.result
}
async function retryPageCall(tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (tab.url !== payload.canvasURL) throw preparationError('uncertain', 'retry-node')
  if (command === 'restore') await prepareTaskTab(tab, payload.job)
  const result = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: videoRetryPage, args: [command, payload] }))
  return result?.[0]?.result
}
async function batchPageCall(tabId, command, payload) {
  const tab = await chrome.tabs.get(tabId)
  if (tab.url !== payload.canvasURL || !sessionURL(tab.url)) throw preparationError('page_changed', command)
  if (payload.entries?.some(e => e.fingerprint)) await prepareNativeVideoRuntime(tabId)
  else await preparePageRuntime(tabId)
  const result = await pageReply(pageScript({ target: { tabId }, world: 'MAIN', func: batchPage, args: [command, payload] }), 60000)
  return result?.[0]?.result
}
// 同批各项的检查点分别保存；当前任务写实时 local，其余写各自的检查点。
function batchIO(config, job) {
  return {
    read: () => storage.get(['local', 'batchCheckpoints', 'retryWatch']),
    page: batchPageCall,
    readJob: peer => batchReader.read(config, job, peer),
    authorize: request => api(config, `/jobs/${encodeURIComponent(job.id)}/submit-batch`, request, 'POST', job),
    report: (peer, phase, extra) => report(config, peer, phase, extra),
    setWatch: retryWatch => storage.set({ retryWatch }),
    async write(entries) {
      const { local, batchCheckpoints } = await storage.get(['local', 'batchCheckpoints'])
      const checkpoints = { ...batchCheckpoints }
      let current = local
      for (const entry of entries) {
        const own = !!job && entry.local.jobId === job.id && current?.jobId === job.id
        if (own) current = { ...current, ...entry.local }
        if (checkpoints[entry.key]) checkpoints[entry.key] = { ...checkpoints[entry.key], local: own ? current : entry.local }
      }
      await storage.set({ local: current, batchCheckpoints: checkpoints })
    },
  }
}
async function failAttention(config, job, local, code, errorStep = '', referenceNumber = 0, scope = primaryScope, diagnostic = {}) {
  await stopProgressWatch(local)
  const preparation = { step: errorStep, referenceNumber, ...diagnostic }
  await scope.save({ ...local, errorCode: code, errorStep, preparation, automaticRecovery: null })
  await report(config, job, 'attention', { errorCode: code, preparation })
}
async function retryOrPause(config, job, local, failure, stage, scope = primaryScope) {
  const diagnostic = stage === 'prepare' ? await canvasRecovery.note(job, local, failure) : canvasDiagnostic(canvasReason(failure))
  const recovery = job.phase !== 'attention' && nextRecovery(local.automaticRecovery, failure, stage)
  if (!recovery) return failAttention(config, job, local, failure.code, failure.step, failure.referenceNumber, scope, diagnostic)
  const preparation = { step: recovery.step, referenceNumber: recovery.referenceNumber, ...diagnostic }
  await scope.save({ ...local, errorCode: '', errorStep: '', preparation, automaticRecovery: recovery })
  // Keep the task running while recovering. No error message, URL or credentials
  // from the page is sent to the server, and a paused task is not auto-resumed.
  if (stage === 'prepare' && recovery.attempts === 1) await report(config, job, 'preparing', { preparation })
}
async function restoreObservedCanvas(job, local) {
  const canvasURL = local.canvasSessionURL || local.sessionURL
  const payload = { sessionURL: canvasURL, knownCanvas: true }
  const found = await canvasCall(job, local.tabId, 'probe-canvas', payload)
  if (!found.ok) throw new Error(found.code === 'canvas_uncertain' ? 'uncertain' : found.code || 'page_changed')
  if (found.unavailable || found.notCanvas || found.ready && found.sessionURL !== canvasURL) throw new Error('uncertain')
  if (found.ready) return
  if (found.openCanvas) {
    const opened = await canvasCall(job, local.tabId, 'open-existing-canvas', { ...payload, entryId: found.entryId })
    if (!opened.ok) throw new Error(opened.code === 'canvas_uncertain' ? 'uncertain' : opened.code || 'page_changed')
  }
  // Re-probe after the native pane has mounted. Never discover or create here.
  throw new Error('page_changed')
}
async function stopProgressWatch(local) {
  if (!local?.progressWatchKey || !local.tabId || stoppedWatchKey === local.progressWatchKey) return
  await nodeCall(local.tabId, 'unwatch-progress', { watchKey: local.progressWatchKey, canvasURL: local.canvasSessionURL || local.sessionURL }).then(() => { stoppedWatchKey = local.progressWatchKey }).catch(() => {})
}
async function progressSignal(message, sender) {
  const { local, currentJob } = await storage.get(['local', 'currentJob'])
  if (!validProgressSignal(message, sender, currentJob, local, chrome.runtime.id)) return { stop: true }
  progressPending = true
  if (!working) {
    clearTimeout(canvasTimer)
    canvasTimer = setTimeout(() => { void tick() }, 150)
    canvasTimer.unref?.()
  }
  return { accepted: true }
}
async function openTaskPage() {
  // Serialize with preparation so opening the popup cannot replace an in-flight
  // intent snapshot or create a second task tab while the worker is submitting.
  if (working) throw new Error('正在同步任务页面，请稍后再打开')
  working = true
  try {
    const { config, currentJob: current, local: stored, landingTabId, canvasURL, canvasCreation } = await storage.get(['config', 'currentJob', 'local', 'landingTabId', 'canvasURL', 'canvasCreation'])
    const job = current && !['done', 'failed', 'stopped'].includes(current.phase) ? current : null
    const createTab = url => job?.pool || config?.scope === 'pool' ? chrome.tabs.create({ url, active: false }) : createExecutionTab(url, { userInitiated: true })
    await retryExecutionWindow()
    const local = job ? stored?.jobId === job.id ? stored : { jobId: job.id } : null
    const started = job && submissionStarted(job, local)
    const pinned = job ? sessionURL(job.sessionUrl || local.sessionURL) : ''
    const entry = sessionURL(canvasCreation?.sessionURL) || sessionURL(canvasURL) || VIDEO_PAGE
    const tabId = job ? local.tabId || canvasCreation?.tabId : canvasCreation?.tabId || landingTabId
    let tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null
    if (!started && canvasPending(canvasCreation) && canvasCreation.selectIntent && !tab && !canvasCreation.sessionURL) throw new Error('画布创建结果待确认，请找回原任务页面后继续检查，不会重新创建。')
    if (!started && canvasPending(canvasCreation) && tab) {
      await activateTaskTab(tab); return { ok: true }
    }
    if (!started && entry !== VIDEO_PAGE && tab?.url !== entry) {
      // Reuse an exact user-bound canvas, without selecting another conversation.
      const matches = [...await executionTabs(), ...await chrome.tabs.query({ url: 'https://www.doubao.com/*' })]
      tab = matches.find(candidate => candidate.url === entry) || null
    }
    if (started) {
      // Never turn an uncertain submission into a fresh chat. Restore only an
      // already recorded conversation, or focus the original tab for inspection.
      if (!tab && !pinned) throw new Error('提交结果待确认，请保留或找回原豆包对话。不会打开新任务重复发送。')
      tab = tab ? await chrome.tabs.update(tab.id, { ...(pinned && tab.url !== pinned ? { url: pinned } : {}) }) : await createTab(pinned)
    } else if (tab && (tab.url === entry || entry === VIDEO_PAGE && (entryURL(tab.url) || legacyVideoPage(tab.url)))) {
      tab = await chrome.tabs.update(tab.id, { ...(legacyVideoPage(tab.url) ? { url: entry } : {}) })
    } else {
      tab = await createTab(entry)
    }
    await activateTaskTab(tab)
    if (job) await saveLocal({ ...local, ...(started ? { intent: true } : {}), ...(pinned ? { sessionURL: pinned } : {}), tabId: tab.id })
    else await storage.set({ landingTabId: tab.id })
    if (canvasCreation && (!started && canvasPending(canvasCreation) || job?.id === canvasCreation.jobId)) await storage.set({ canvasCreation: { ...canvasCreation, tabId: tab.id, ...(canvasCreation.probeCandidateURL === entry ? { probeTabId: tab.id } : {}) } })
    return { ok: true }
  } finally { working = false }
}
const downloadErrors = ['download', 'download_timeout', 'result_parameters']
async function pauseTransfer(config, job, local, code) {
  await saveLocal({ ...local, transferring: false, errorCode: code, resumeDelivery: false })
  if (job.phase !== 'attention' || job.errorCode !== code) await report(config, job, 'attention', { errorCode: code })
}
async function syncTransfer(config, job, local) {
  let current
  try { current = await inspectTransfer() } catch { /* Missing listeners are not active transfers. */ }
  if (!sameTransfer(local.transfer, current) && ['done', 'error'].includes(local.transfer?.state)) current = local.transfer
  if (!sameTransfer(local.transfer, current)) { await pauseTransfer(config, job, local, 'download'); return }
  const failure = transferFailure(current)
  if (failure) {
    if (current.state === 'active') await transferRequest('cancel', current).catch(() => {})
    await pauseTransfer(config, job, { ...local, transfer: current }, failure); return
  }
  const next = { ...local, transfer: current, transferring: current.state === 'active', returned: current.state === 'done', errorCode: '' }
  await saveLocal(next)
  if (current.state === 'done') return
  const delivery = transferDelivery(current)
  if (job.phase !== 'downloading' || JSON.stringify(delivery) !== JSON.stringify(job.delivery && transferDelivery(job.delivery)) || Date.now() - Date.parse(job.delivery?.updatedAt || '') > 30_000 || !job.delivery?.updatedAt) {
    await report(config, job, 'downloading', { delivery })
  }
}
async function download(config, job, local) {
  const active = await inspectTransfer()
  if (active?.state === 'active') {
    if (active.jobId !== job.id || (active.attempt || 0) !== (job.attempt || 0)) return
    await syncTransfer(config, job, { ...local, transfer: active }); return
  }
  // 单个传输槽可以复用，但先保留上一项的终态回执，不能把轮转误判为失联。
  if (active && active.jobId !== job.id && ['done', 'error'].includes(active.state)) {
    const { batchCheckpoints } = await storage.get('batchCheckpoints')
    const key = `${active.jobId}:${active.attempt || 0}`, saved = batchCheckpoints?.[key]
    if (sameTransfer(saved?.local?.transfer, active)) await storage.set({ batchCheckpoints: { ...batchCheckpoints, [key]: { ...saved, local: { ...saved.local, transfer: active } } } })
  }
  const permission = mediaOrigin(local.videoURL)
  if (!await chrome.permissions.contains({ origins: [permission] })) {
    await pauseTransfer(config, job, { ...local, downloadPermission: permission }, 'download_permission'); return
  }
  const transfer = { jobId: job.id, attempt: job.attempt, transferId: crypto.randomUUID() }
  const next = { ...local, transfer, downloadPermission: null, errorCode: '', transferring: false, resumeDelivery: false }
  await saveLocal(next)
  if (!['downloading', 'saving'].includes(job.phase)) await report(config, job, 'downloading')
  try {
    const receipt = await startTransfer({ ...transfer, config, videoURL: local.videoURL, params: job.params })
    await syncTransfer(config, job, { ...next, transfer: receipt })
  } catch { await pauseTransfer(config, job, next, 'download') }
}

async function prepareOne(config, job, scope = primaryScope, window) {
  let { local } = await scope.read()
  let preparingNode = false
  const nativeDraft = usesNativeDraft(job)
  if (actionFor(job, local) !== 'prepare' || recoveryDelay(local)) return
  // 服务端原节点回执可恢复丢失的本机元数据；这里只登记身份，不新建或写草稿。
  if (!job.retryOf && job.target?.nodeId && /^https:\/\/www\.doubao\.com\/chat\/\d+$/.test(job.target.canvasUrl) && !local.canvasNodeId && !local.nodeCreateIntent) {
    local = { ...local, canvasNodeId: job.target.nodeId, canvasSessionURL: job.target.canvasUrl, targetReported: true, videoStep: local.videoStep || 'parameters' }
    await scope.save(local)
  }
  const confirmActive = async () => {
    window?.check()
    let current
    try { current = job.batch ? await batchReader.read(config, job) : await api(config, '/claim') } catch (error) { if (error.code === 60045) throw error; throw preparationError('connection', 'check-task') }
    if (job.batch && (current?.batch?.command !== job.batch.command || current.batch.command === 'wait' || current.phase !== 'preparing' || (current.batch.resume || 0) !== (job.batch.resume || 0))) throw Object.assign(Error('batch_wait'), { code: 60045 })
    if (current?.id !== job.id || current.phase !== 'preparing' || current.submissionStarted || job.pool && current.attempt !== job.attempt) throw preparationError('uncertain', 'check-task')
  }
  const page = (task, select = false, native = false) => !window && !nativeDraft ? task() : (window ? native && nativeDraft ? window.native : window.page : task => task())(async () => {
    await confirmActive()
    if (select && !nativeDraft) {
      const next = (await scope.read()).local
      const ready = await nodeCall(next.tabId, 'prepare-native', { job, nodeId: next.canvasNodeId, canvasURL: next.canvasSessionURL })
      if (!ready?.ok) throw preparationError(ready?.code || 'editor_not_ready', 'select-video-node')
    }
    const result = await task()
    if (result?.ok === false && !localPreparationCodes.has(result.code)) window?.stop()
    return result
  })
  try {
    if (window && !local.tabId) {
      if (local.canvasNodeId || local.nodeCreateIntent || local.intent) throw preparationError('uncertain', 'check-canvas')
      local = { ...local, tabId: window.anchor.tabId }
      await scope.save(local)
    }
    const creation = await page(() => canvasStep(config, job, scope))
    local = { ...local, tabId: creation.tabId }
    await scope.save(local)
    if (creation.errorCode) {
      const code = ['canvas_uncertain', 'uncertain'].includes(creation.errorCode) ? 'page_changed' : preparationCodes.has(creation.errorCode) ? creation.errorCode : 'page_changed'
      window?.stop()
      const diagnostic = await canvasRecovery.note(job, local, { code, reason: creation.reason }, creation)
      await failAttention(config, job, local, code, creation.errorStep === 'execution-window' ? 'execution-window' : 'check-canvas', 0, scope, diagnostic)
      return
    }
    if (creation.phase !== 'ready') {
      if (creation.reason) {
        const diagnostic = await canvasRecovery.note(job, local, { code: 'page_changed', reason: creation.reason, step: 'check-canvas' }, creation)
        const preparation = { step: 'check-canvas', ...diagnostic }
        const latest = (await scope.read()).local
        if (JSON.stringify(latest.preparation) !== JSON.stringify(preparation)) { await scope.save({ ...latest, preparation }); await report(config, job, 'preparing', { preparation }) }
      }
      return
    }
    local = { ...local, canvasSessionURL: creation.sessionURL, errorCode: '', errorStep: '' }
    await scope.save(local)
    preparingNode = true
    if (local.canvasNodeId && !job.retryOf) {
      const readiness = await page(async () => {
        await prepareNativeVideoRuntime(local.tabId)
        const replies = await pageReply(pageScript({ target: { tabId: local.tabId }, world: 'MAIN', func: canvasReadinessPage, args: [{ sessionURL: local.canvasSessionURL, nodeId: local.canvasNodeId, job }] }))
        return replies?.[0]?.result
      }, false, true)
      if (!readiness?.ready) {
        const error = preparationError(readiness?.code || 'node_component_unavailable', 'check-video-parameters')
        error.reason = readiness?.reason || 'canvas_runtime_not_ready'
        throw error
      }
    }
    let preparationWrites=Promise.resolve()
    const serializePreparation=operation=>{const result=preparationWrites.then(operation);preparationWrites=result;preparationWrites.catch(()=>{});return result}
    const progress = preparation => serializePreparation(async () => {
      const latest = (await scope.read()).local
      const measured={...preparation,referenceTimings:mergeReferenceTimings(latest?.preparation?.referenceTimings,preparation.referenceTimings)}
      await scope.save({ ...latest, preparation:measured })
      await report(config, job, 'preparing', { preparation:measured })
    })
    const savePreparation = next => serializePreparation(async () => {
      const latest = (await scope.read()).local
      await scope.save({ ...next, preparation: latest?.jobId === next.jobId ? latest.preparation : next.preparation })
    })
    const observeTiming=timing=>serializePreparation(async()=>{
      const latest=(await scope.read()).local
      const preparation={...latest.preparation,referenceTimings:mergeReferenceTimings(latest.preparation?.referenceTimings,[timing])}
      await scope.save({...latest,preparation})
      await report(config,job,'preparing',{preparation})
    })
    if (!window && await chrome.offscreen.hasDocument()) await referenceRequest('clear').catch(() => {})
    local = await advanceVideoPreparation(job, local, {
      plannedNodes: true, nativeDraft, save: savePreparation,
      restoreRetryNode: payload => page(() => retryPageCall(local.tabId, 'restore', payload)),
      verifyRetryNode: payload => page(() => retryPageCall(local.tabId, 'verify', payload)),
      call: (command, payload) => page(() => nodeCall(local.tabId, command, payload), false, true),
      directReference: next => advanceBatchReferences(job, next, {
        save: savePreparation, progress, observeTiming, confirmActive, pageConfirmsActive: !!window || nativeDraft,
        api: (path, body, method) => api(config, path, body, method, job),
        page: (command, payload) => page(() => directReferenceCall(next.tabId, command, payload), true, true),
        native: (command, payload) => page(() => nativeReferenceCall(next.tabId, command, payload), true, true),
        ...(window ? { claimReference: async (index, state) => {
          const owner = await window.scopes.claimReference(job, state, index)
          if (!owner) return true
          const source = await batchReader.read(config, job, owner)
          if (source?.id !== owner.id || source.phase !== 'preparing' || source.batch?.command !== 'prepare') throw preparationError('direct_reference_upload', 'shared-reference', index + 1)
          return false
        } } : {}),
        checkReference: index => page(() => nodeCall(next.tabId, 'check-reference', { job, nodeId: next.canvasNodeId, canvasURL: next.canvasSessionURL, index }), true, true).then(result => { if (!result?.ok) throw preparationError(result?.code || 'reference_upload', 'check-reference', index + 1) }),
        release: payload => page(() => directReferenceCall(next.tabId, 'release', payload)).catch(() => {}),
      }),
      releaseReference: async () => { await referenceRequest('clear').catch(() => {}) },
      confirmActive, progress,
      report: (phase, extra) => report(config, job, phase, extra),
      ...(holdsSubmit(job) ? {
        holdReady: current => holdFresh(job, current),
        holdSubmit: async current => {
          const checked = await batchPageCall(current.tabId, 'submit-check', { canvasURL: current.canvasSessionURL, entries: [{ jobId: job.id, attempt: job.attempt || 0, nodeId: current.canvasNodeId, fingerprint: current.nativeDraftFingerprint }] })
          if (!checked?.ok) throw preparationError(['login', 'verification', 'page_changed', 'uncertain'].includes(checked?.code) ? checked.code : 'controls_not_ready', 'submit-all')
        },
      } : {}),
    })
    if (!window && holdsSubmit(job) && holdFresh(job, local) && !local.intent) {
      const outcome = await submitGroup(job, batchIO(config, job))
      if (outcome !== 'wait') local = (await scope.read()).local
    }
    if (local.automaticRecovery) {
      const latest = (await scope.read()).local
      await scope.save({ ...latest, automaticRecovery: null })
    }
    await canvasRecovery.progress(job, (await scope.read()).local)
  } catch (error) {
    if (!window && !preparingNode) throw error
    if (error.code === 60045) return
    const latest = (await scope.read()).local
    const failure = preparationFailure(error)
    failure.referenceNumber ||= latest.videoStep === 'references' ? (latest.referenceIndex || 0) + 1 : 0
    if (window && !localPreparationCodes.has(failure.code)) window.stop()
    await retryOrPause(config, job, latest, failure, latest.intent ? 'observe' : 'prepare', scope)
  }
}

async function tick() {
  if (working) return
  working = true
  clearTimeout(canvasTimer)
  progressPending = false
  try {
    const snapshot = await storage.get(['config', 'local', 'currentJob', 'canvasCreation', 'batchCheckpoints'])
    const { config, local: stored } = snapshot
    if (!config?.token) return
    const job = await api(config, '/claim')
    snapshot.batchCheckpoints = await pruneBatchCheckpoints(snapshot, job, previous => api(config, `/jobs/${encodeURIComponent(previous.id)}`, {}, 'GET', previous))
    let previousEnded = false
    if (snapshot.currentJob?.batch && snapshot.currentJob.id !== job?.id) {
      await stopProgressWatch(stored)
      const previous = await api(config, `/jobs/${encodeURIComponent(snapshot.currentJob.id)}`, {}, 'GET', snapshot.currentJob)
      previousEnded = ['done', 'failed', 'stopped'].includes(previous.phase)
    }
    const switched = switchCheckpoint(snapshot, job, previousEnded)
    await storage.set({ ...switched, lastSync: Date.now(), connectionError: '' })
    if (!job) {
      await syncRetry(null, batchIO(config, null)).catch(() => {})
      await stopProgressWatch(stored)
      if (stored?.transfer) {
        const current = await inspectTransfer().catch(() => null)
        if (sameTransfer(stored.transfer, current) && current.state === 'active') await transferRequest('cancel', current).catch(() => {})
      }
      if (await chrome.offscreen.hasDocument()) await referenceRequest('clear')
      if (stored?.directReference) {
        const direct = stored.directReference
        await directReferenceCall(stored.tabId, 'release', { canvasURL: stored.canvasSessionURL, nodeId: stored.canvasNodeId, job: { id: stored.jobId }, index: direct.index, meta: direct.meta }).catch(() => {})
        await saveLocal({ ...stored, directReference: null })
      }
      return
    }
    // 页面内监视器在原节点即时重试；这里每轮续期名单并上报累计次数。
    let retryNodes = null
    try { retryNodes = await syncRetry(job, batchIO(config, job)) } catch { /* 页面未就绪时下一轮再同步 */ }
    let local = switched.local
    if (retryNodes) local = (await storage.get('local')).local || local
    const action = actionFor(job, local)
    if (action === 'reconcile') {
      local = { ...local, intent: true, sessionURL: job.sessionUrl || '' }
      await failAttention(config, job, local, 'uncertain'); return
    }
    if (action === 'attention' || action === 'idle') return
    if (recoveryDelay(local) && !(action === 'prepare' && job.batch?.preparePeers?.length > 1)) return
    if (action === 'prepare') {
      const peers = await preparationJobs(job, peer => batchReader.read(config, job, peer))
      if (peers.length) {
        const all = await storage.get(['local', 'batchCheckpoints'])
        const canvasURL = job.target?.canvasUrl || job.canvasCache?.url
        const anchor = [all.local, ...Object.values(all.batchCheckpoints || {}).map(e => e.local)].find(l => l?.canvasNodeId && l.tabId && l.canvasSessionURL === canvasURL)
        if (anchor) {
          if (await chrome.offscreen.hasDocument()) await referenceRequest('clear').catch(() => {})
          const scopes = preparationScopes(storage, config, peers)
          for (const peer of peers) preparationActiveJobs.set(`${peer.id}:${peer.attempt || 0}`, peer)
          try { await runPreparationWindow(peers, {
            init: peer => scopes.scope(peer).init(),
            advance: async (peer, control) => {
              const scope = scopes.scope(peer), started = Date.now()
              for (let step = 0; step < (peer.batch.submitAll ? 40 : 1); step++) {
                const before = (await scope.read()).local
                await prepareOne(config, peer, scope, { ...control, scopes, anchor })
                const after = (await scope.read()).local
                if (!after || after.intent || after.submitReady || after.errorCode || after.automaticRecovery || Date.now() - started > 15000 || [after.videoStep, after.referenceIndex, after.canvasNodeId, after.targetReported].join(':') === [before?.videoStep, before?.referenceIndex, before?.canvasNodeId, before?.targetReported].join(':')) break
                progressPending = true
              }
            },
          }) } finally { preparationActiveJobs.clear() }
          if (holdsSubmit(job)) await submitGroup(job, batchIO(config, job))
          return
        }
      }
      await prepareOne(config, job)
      return
    }
    if (action === 'observe') {
      // 自动重试已交回人工的项保持暂停，显式继续后才恢复。
      if (job.phase === 'attention' && retryCodes.includes(job.errorCode) && !local.resumeDelivery) return
      if (job.phase === 'attention' && [...downloadErrors, 'download_permission'].includes(job.errorCode) && !local.resumeDelivery && !local.transfer && !local.transferring) {
        await pauseTransfer(config, job, local, job.errorCode); return
      }
      if (downloadErrors.includes(local.errorCode)) { await pauseTransfer(config, job, local, local.errorCode); return }
      if (local.downloadPermission && !await chrome.permissions.contains({ origins: [local.downloadPermission] })) {
        await pauseTransfer(config, job, local, 'download_permission'); return
      }
      if (local.transfer || local.transferring) { await syncTransfer(config, job, local); return }
      if (!local.sessionURL && job.sessionUrl) { local.sessionURL = job.sessionUrl; await saveLocal(local) }
      if (!local.tabId) {
        if (!sessionURL(local.sessionURL)) return
        let tab
        try { tab = job.pool ? await chrome.tabs.create({ url: local.sessionURL, active: false }) : await createExecutionTab(local.sessionURL) }
        catch (error) { await failAttention(config, job, local, preparationCodes.has(error.message) ? error.message : 'execution_window', 'execution-window'); return }
        local.tabId = tab.id; await saveLocal(local); return
      }
      const tab = await chrome.tabs.get(local.tabId).catch(() => null)
      if (!tab) {
        if (!job.pool) { await failAttention(config, job, local, 'execution_window', 'execution-window'); return }
        local.tabId = null; await saveLocal(local); return
      }
      if (tab.status !== 'complete') return
      let observed
      try {
        if (local.canvasNodeId && local.automaticRecovery?.scope === 'observe') await restoreObservedCanvas(job, local)
        if (canWatchProgress(job, local)) {
          if (!local.progressWatchKey) { local.progressWatchKey = crypto.randomUUID(); await saveLocal(local) }
          stoppedWatchKey = ''
          await nodeCall(local.tabId, 'watch-progress', { job: { id: job.id }, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL || local.sessionURL, watchKey: local.progressWatchKey })
        } else await stopProgressWatch(local)
        observed = local.canvasNodeId
          ? await nodeCall(local.tabId, 'observe', { job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL || local.sessionURL })
          : await tabCall(local.tabId, 'observe', { job, sessionURL: local.sessionURL })
      } catch (error) {
        await retryOrPause(config, job, local, { code: preparationCodes.has(error.message) ? error.message : 'page_connection', step: 'check-canvas' }, 'observe'); return
      }
      if (!observed.ok) { if (job.phase !== 'attention') await retryOrPause(config, job, local, { code: observed.code || 'uncertain', step: 'check-canvas' }, 'observe'); return }
      if (local.automaticRecovery) { local = { ...local, automaticRecovery: null }; await saveLocal(local) }
      let receipt
      if (local.canvasNodeId && (job.retryOf || observed.failureReason === 'content_review')) {
        receipt = await retryPageCall(local.tabId, 'inspect', { job, nodeId: local.canvasNodeId, canvasURL: local.canvasSessionURL || local.sessionURL })
        if (job.retryOf && (!receipt?.ok || receipt.generationKey === job.retryGenerationKey)) observed.accepted = false
        if (observed.failureReason === 'content_review' && receipt?.ok && !receipt.rejected) return
      }
      if (!local.sessionURL) { local.sessionURL = sessionURL(observed.sessionURL); await saveLocal(local) }
      if (local.canvasNodeId && !observed.accepted) {
        // The webpage can take time to acknowledge its send click. Keep watching
        // the same node briefly; never return to preparation or click again.
        if (local.submissionStartedAt && Date.now() - local.submissionStartedAt < 90000) return
        if (job.phase !== 'attention') await failAttention(config, job, local, 'uncertain')
        return
      }
      if (observed.accepted && local.errorCode && !local.downloadPermission) {
        local = { ...local, errorCode: '', errorStep: '' }; await saveLocal(local)
      }
      if (observed.failed && job.batch?.retryTarget > 0 && local.canvasNodeId) {
        if (job.phase === 'attention' && retryCodes.includes(job.errorCode)) {
          // 用户显式继续：恢复为已受理，下一轮重新交给页面监视器在原节点重试。
          await report(config, job, 'accepted', { sessionUrl: local.sessionURL })
          await saveLocal({ ...local, errorCode: '', errorStep: '', resumeDelivery: false }); return
        }
        if (job.batch.retry && observed.failureReason !== 'quota_exhausted') {
          const watched = retryNodes?.[local.canvasNodeId]
          if (!watched) return // 监视器状态未知，下一轮再核对，不提前判失败
          if (watched.unavailable || watched.stalled) { await failAttention(config, job, local, watched.unavailable ? 'retry_unavailable' : 'retry_stalled', 'retry-node'); return }
          if (!watched.manual) return // 页面内正在原节点重试
        }
      }
      if (observed.failed) {
        await stopProgressWatch(local)
        // A paused/uncertain request can have reached a terminal page result.
        // Reconcile its receipt first; existing servers require accepted → failed.
        if (['submitting', 'attention'].includes(job.phase)) await report(config, job, 'accepted', { sessionUrl: local.sessionURL })
        const errorCode = ['content_review', 'quota_exhausted'].includes(observed.failureReason) ? observed.failureReason : 'generation'
        const target = local.canvasNodeId ? { canvasUrl: local.canvasSessionURL || local.sessionURL, nodeId: local.canvasNodeId, generationVersion: receipt?.generationVersion || observed.generationVersion || '', generationKey: receipt?.generationKey || '' } : undefined
        await report(config, job, 'failed', { errorCode, target })
        await saveLocal({ ...local, errorCode, errorStep: observed.failureReason || '' }); return
      }
      if (['submitting', 'attention'].includes(job.phase)) { await report(config, job, 'accepted', { sessionUrl: local.sessionURL, resumeDelivery: !!local.resumeDelivery }); return }
      if (observed.videoURL) {
        await stopProgressWatch(local)
        local.videoURL = observed.videoURL; await saveLocal(local)
        await download(config, job, local)
      } else if (observed.generating && ['accepted', 'generating'].includes(job.phase)) {
        const percent = observed.generationPercent
        const valid = typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100
        // Compare with the server checkpoint, not a local acknowledgement: a
        // lost event response is reconciled on claim without duplicate sends.
        if (job.phase !== 'generating' || valid && percent !== job.generationPercent) {
          await report(config, job, 'generating', valid ? { generationPercent: percent } : {})
        }
      }
    }
  } catch { await storage.set({ connectionError: '连接暂时中断，系统保留原任务，请检查网页或网络。不会自动重复生成。' }) }
  finally {
    try {
      // 本轮全部并发准备已收束；恢复屏障还会等待未完成的原始写操作。
      await canvasRecovery.process()
      const { config, currentJob, canvasCreation, local } = await storage.get(['config', 'currentJob', 'canvasCreation', 'local'])
      if (config?.token && currentJob && (currentJob.batch || !['done', 'failed', 'stopped', 'attention'].includes(currentJob.phase) && !local?.errorCode && (!canvasCreation?.errorCode || submissionStarted(currentJob, local)))) {
        clearTimeout(canvasTimer)
        const concurrentPreparation = currentJob.batch?.command === 'prepare' && currentJob.batch.preparePeers?.length > 1
        const delay = concurrentPreparation ? 1000 : local?.automaticRecovery ? Math.max(1000, recoveryDelay(local)) : currentJob.phase === 'preparing' ? Math.max(1000, (canvasCreation?.probeRetryAt || 0) - Date.now(), (canvasCreation?.recovery?.nextAt || 0) - Date.now()) : currentJob.batch ? 1000 : ['accepted', 'generating'].includes(currentJob.phase) && local?.canvasNodeId ? 30000 : 5000
        canvasTimer = setTimeout(() => { void tick() }, progressPending && !local?.automaticRecovery ? 150 : delay)
        canvasTimer.unref?.()
      }
    } finally { working = false }
  }
}

chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'video-queue') void tick() })
chrome.runtime.onStartup.addListener(() => { void chrome.alarms.create('video-queue', { periodInMinutes: 0.5 }); void tick() })
chrome.runtime.onInstalled.addListener(() => { void chrome.alarms.create('video-queue', { periodInMinutes: 0.5 }) })
chrome.tabs.onUpdated?.addListener((tabId, change, tab) => {
  if (change.status !== 'complete') return
  void storage.get(['local', 'currentJob']).then(({ local, currentJob }) => {
    if (canWatchProgress(currentJob, local) && tabId === local.tabId && tab.url === (local.canvasSessionURL || local.sessionURL)) {
      void progressSignal({ jobId: local.jobId, nodeId: local.canvasNodeId, watchKey: local.progressWatchKey }, { id: chrome.runtime.id, frameId: 0, tab, url: tab.url })
    }
  })
})
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'verify-native-references') {
    if (sender.id !== chrome.runtime.id) return false
    void verifyNativeReferences(message, sender).then(reply).catch(() => reply({ ok: false, code: 'page_connection' }))
    return true
  }
  if (message.type === 'video-node-changed') {
    if (sender.id !== chrome.runtime.id) return false
    void progressSignal(message, sender).then(reply).catch(() => reply({ accepted: false }))
    return true
  }
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('')) || ['transfer', 'reference-transfer', TRANSFER_TARGET].includes(message.target)) return false
  const run = async () => {
    if (working && ['continue', 'pair', 'disconnect'].includes(message.type)) throw new Error('正在同步任务进度，请稍后再操作。')
    if (message.type === 'video-transfer-changed') {
      const { local, batchCheckpoints } = await storage.get(['local', 'batchCheckpoints'])
      if (sameTransfer(local?.transfer, message) || Object.values(batchCheckpoints || {}).some(v => sameTransfer(v.local?.transfer, message))) { progressPending = true; if (!working) void tick() }
      return { ok: true }
    }
    if (message.type === 'pair') {
      const origin = siteOrigin(message.origin)
      const { config: previous } = await storage.get('config')
      if (previous?.token) {
        let pending
        try { pending = await api(previous, '/claim') } catch (error) { if (error.code !== 60015) throw new Error('请先恢复原网站连接，再更换连接') }
        if (pending) throw new Error('请先完成或停止当前任务，再连接其他网站')
      }
      const paired = await api({ origin }, '/pair', { code: message.code, name: message.name })
      await storage.set({ config: { origin, ...paired }, local: null, currentJob: null, batchCheckpoints: {}, retryWatch: null, canvasCreation: null, canvasMode: 'auto', canvasURL: '' }); void tick(); return { ok: true }
    }
    if (message.type === 'status') { const { config, currentJob, local, connectionError, lastSync, canvasURL, canvasCreation, canvasMode } = await storage.get(['config', 'currentJob', 'local', 'connectionError', 'lastSync', 'canvasURL', 'canvasCreation', 'canvasMode']); return { origin: config?.origin, scope: config?.scope, job: currentJob, local, connectionError, lastSync, canvasURL, canvasCreation, canvasMode } }
    if (message.type === 'open-page') return openTaskPage()
    if (['create-canvas', 'bind-canvas'].includes(message.type)) throw new Error('请在网站视频任务块点击发送，扩展会自动复用可用画布，没有时才创建，无需单独创建或绑定。')
    if (message.type === 'inspect-page') {
      const { canvasURL, canvasCreation } = await storage.get(['canvasURL', 'canvasCreation'])
      const url = sessionURL(canvasCreation?.sessionURL) || sessionURL(canvasURL)
      const tabs = await chrome.tabs.query({ url: 'https://www.doubao.com/*' })
      const matches = tabs.filter(tab => (url ? tab.url === url : tab.id === canvasCreation?.tabId) && tab.status === 'complete')
      const tab = matches.find(tab => tab.active) || matches[0]
      if (!tab) throw new Error('请先打开已绑定画布，等待画布加载完成后再检查')
      const results = await pageScript({ target: { tabId: tab.id }, func: pageStructure })
      return { report: results[0]?.result }
    }
    if (message.type === 'continue') {
      const { config, currentJob: job, local, canvasCreation } = await storage.get(['config', 'currentJob', 'local', 'canvasCreation'])
      if (message.jobId && (message.jobId !== job?.id || (message.attempt || 0) !== (job?.attempt || 0) || ['done', 'failed', 'stopped'].includes(job.phase))) throw new Error('任务状态已变化，请查看当前任务后再继续。')
      if (local?.downloadPermission && !await chrome.permissions.contains({ origins: [local.downloadPermission] })) throw new Error('请先允许本次视频下载权限，再继续回传。')
      await retryExecutionWindow()
      if (canvasCreation?.errorCode && job) await storage.set({ canvasCreation: resumeCanvasPreparation(canvasCreation, job.id) })
      if (job?.phase === 'attention' && !submissionStarted(job, local)) {
        if (await chrome.offscreen.hasDocument()) await referenceRequest('clear')
        await report(config, job, 'preparing'); await saveLocal({ ...local, errorCode: '', errorStep: '', automaticRecovery: null })
      }
      if (local && (local.transfer || local.transferring || downloadErrors.includes(local.errorCode))) {
        const current = await inspectTransfer().catch(() => null)
        const active = sameTransfer(local.transfer, current) && current.state === 'active'
        await saveLocal({ ...local, errorCode: '', transfer: active ? current : null, transferring: active })
      }
      if (local && submissionStarted(job, local)) {
        const latest = (await storage.get('local')).local
        await saveLocal({ ...latest, errorCode: '', resumeDelivery: true, automaticRecovery: null })
      }
      void tick(); return { ok: true }
    }
    if (message.type === 'disconnect') {
      const { config, canvasCreation } = await storage.get(['config', 'canvasCreation'])
      if (canvasPending(canvasCreation) && canvasCreation.selectIntent) throw new Error('画布创建结果尚未确认，请先检查原任务页面')
      if (config?.token) {
        let job
        try { job = await api(config, '/claim') } catch (error) { if (error.code !== 60015) throw new Error('网络连接失败，请恢复连接后重试') }
        if (job) throw new Error('请先在画布停止或完成该浏览器任务')
      }
      await storage.remove(['config', 'local', 'currentJob', 'connectionError']); return { ok: true }
    }
    if (message.type === 'transfer-done') {
      const { local } = await storage.get('local')
      if (!local?.transfer && local?.jobId === message.jobId && (local.attempt || 0) === (message.attempt || 0)) await saveLocal({ ...local, returned: true, errorCode: '', transferring: false })
      void tick(); return { ok: true }
    }
    if (message.type === 'transfer-error') {
      const { config, currentJob, local } = await storage.get(['config', 'currentJob', 'local'])
      if (!local?.transfer && local?.jobId === message.jobId && (local.attempt || 0) === (message.attempt || 0)) {
        await saveLocal({ ...local, transferring: false, errorCode: message.errorCode === 'result_parameters' ? 'result_parameters' : 'download' })
        if (currentJob?.id === message.jobId) await report(config, currentJob, 'attention', { errorCode: 'download' })
      }
      return { ok: true }
    }
    if (message.type === 'heartbeat') return { ok: true }
    throw new Error('不支持的操作')
  }
  void run().then(reply).catch(error => reply({ error: error.message })); return true
})

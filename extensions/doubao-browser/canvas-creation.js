import { VIDEO_PAGE, entryURL, sessionURL } from './core.js'
import { nextRecovery } from './automatic-recovery.js'

export const CANVAS_REQUEST = '创建一个空白画布，用于图片和视频创作。'
const WAIT_LIMIT = 15 * 60 * 1000
export const canvasPending = state => !!state && state.phase !== 'ready'

// Explicit continuation renews the observation deadline, not the operation.
// It must preserve every consequential click intent and the original session.
export function resumeCanvasCreation(state, jobId, now = Date.now()) {
  if (!state?.errorCode) return state
  return { ...state, errorCode: '', errorStep: '', recovery: null, probeRetries: 0, probeRetryAt: 0, probeStartedAt: now,
    ...(state.phase === 'checking' ? { probeOpened: false } : {}),
    ...(state.errorCode === 'canvas_stopped' ? { jobId } : {}),
    ...(canvasPending(state) && state.selectIntent ? { startedAt: now } : {}) }
}

// One persisted operation, independent of video submission. All consequential
// clicks are preceded by a durable intent; lost acknowledgements are observed,
// never retried. The tab URL is discovered from this operation, never fabricated.
export async function advanceCanvasCreation(initial, io) {
  let state = initial
  const save = async patch => { state = { ...state, ...patch }; await io.save(state); return state }
  const attention = (code, step = '') => save({ errorCode: code, errorStep: step })
  const retry = (code, step = 'check-canvas') => {
    const recovery = nextRecovery(state.recovery, { code, step }, 'canvas-create', io.now())
    return recovery ? save({ recovery }) : attention(code, step)
  }
  const call = (command, extra = {}) => io.call(state.tabId, command, { id: state.id, initialURL: state.initialURL, sessionURL: state.sessionURL, request: CANVAS_REQUEST, draft: state.draft, ...extra })
  if (state.errorCode || state.phase === 'ready') return state
  if (state.recovery?.nextAt > io.now()) return state
  try {
    let tab = state.tabId ? await io.getTab(state.tabId) : null
    if (!tab) {
      if (state.selectIntent && !sessionURL(state.sessionURL)) return attention('canvas_uncertain')
      tab = await io.createTab(sessionURL(state.sessionURL) || VIDEO_PAGE)
      return save({ tabId: tab.id, openIntent: false })
    }
    if (tab.status !== 'complete') return state
    if (state.sessionURL && tab.url !== state.sessionURL || !state.sessionURL && !entryURL(tab.url) && !sessionURL(tab.url)) return attention('page_changed')
    if (state.startedAt && io.now() - state.startedAt > WAIT_LIMIT) return attention('canvas_timeout')
    if (state.phase === 'opening') {
      const result = await call('prepare-work')
      if (!result.ok) return retry(result.code, result.step)
      return save({ phase: 'menu', initialURL: result.pageURL })
    }
    if (state.phase === 'menu') {
      await save({ phase: 'selecting', selectIntent: true, startedAt: io.now() })
      const result = await call('select-canvas')
      if (!result.ok && result.acted === false) {
        await save({ phase: 'opening', selectIntent: false })
        return retry(result.code, result.step)
      }
      // Even a rejected/lost reply may follow a successful click. Observe next.
      return state
    }
    if (state.phase === 'prepare-submit') {
      const result = await call('prepare-canvas-submit')
      if (!result.ok) return retry(result.code, result.step)
      return save({ phase: 'submit-ready', draft: result.draft, recovery: null })
    }
    if (state.phase === 'submit-ready') {
      await save({ phase: 'waiting', submitIntent: true })
      const result = await call('submit-canvas')
      if (!result.ok && result.acted === false) {
        await save({ phase: 'submit-ready', submitIntent: false })
        return retry(result.code, result.step)
      }
      return state
    }
    const result = await call('observe-canvas')
    if (result.reason) await save({ reason: result.reason })
    if (!result.ok) return retry(result.code, result.step)
    if (result.unavailable || result.notCanvas) return attention('canvas_uncertain', 'check-canvas')
    const observedURL = sessionURL(result.sessionURL)
    if (result.sessionURL && !observedURL || state.sessionURL && observedURL && state.sessionURL !== observedURL) return attention('canvas_uncertain')
    if (observedURL && !state.sessionURL) await save({ sessionURL: observedURL })
    // A skill click may navigate before its message/toolbar hydrates. Keep the
    // persisted selecting/submitting intent; only observe, never select again.
    if (result.waiting) return retry('page_changed', 'check-canvas')
    if (result.ready) {
      if (!state.sessionURL) return attention('canvas_uncertain')
      return save({ phase: 'ready', errorCode: '', reason: '', completedAt: io.now(), recovery: null })
    }
    if (result.openCanvas && (!state.openIntent || io.now() - (state.openedAt || 0) >= 5000)) {
      await save({ openIntent: true, openedAt: io.now() })
      const opened = await call('open-canvas', { entryId: result.entryId })
      if (!opened.ok) return retry(opened.code, opened.step)
      return state
    }
    if (result.needsSubmit && state.phase === 'selecting' && !state.submitIntent) return save({ phase: 'prepare-submit', recovery: null })
    if (result.needsSubmit) return attention('canvas_uncertain')
    if (result.needsSelection) return retry('page_changed', 'check-canvas')
    return save({ phase: 'waiting', recovery: null })
  } catch (error) {
    // A service worker/page/navigation interruption cannot erase a click intent.
    // Leave the operation in its persisted phase for read-only reconciliation.
    await save({ reason: 'page_connection_timeout' })
    return retry('page_connection')
  }
}

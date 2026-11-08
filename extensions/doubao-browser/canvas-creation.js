import { VIDEO_PAGE, entryURL, sessionURL } from './core.js'

export const CANVAS_REQUEST = '创建一个空白画布，用于图片和视频创作。'
const WAIT_LIMIT = 15 * 60 * 1000
export const canvasPending = state => !!state && state.phase !== 'ready'

// One persisted operation, independent of video submission. All consequential
// clicks are preceded by a durable intent; lost acknowledgements are observed,
// never retried. The tab URL is discovered from this operation, never fabricated.
export async function advanceCanvasCreation(initial, io) {
  let state = initial
  const save = async patch => { state = { ...state, ...patch }; await io.save(state); return state }
  const attention = (code, step = '') => save({ errorCode: code, errorStep: step })
  const call = (command, extra = {}) => io.call(state.tabId, command, { id: state.id, initialURL: state.initialURL, sessionURL: state.sessionURL, request: CANVAS_REQUEST, draft: state.draft, ...extra })
  if (state.errorCode || state.phase === 'ready') return state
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
      if (!result.ok) return attention(result.code, result.step)
      return save({ phase: 'menu', initialURL: result.pageURL })
    }
    if (state.phase === 'menu') {
      await save({ phase: 'selecting', selectIntent: true, startedAt: io.now() })
      const result = await call('select-canvas')
      if (!result.ok && result.acted === false) return save({ phase: 'opening', selectIntent: false, errorCode: result.code, errorStep: result.step || '' })
      // Even a rejected/lost reply may follow a successful click. Observe next.
      return state
    }
    if (state.phase === 'prepare-submit') {
      const result = await call('prepare-canvas-submit')
      if (!result.ok) return attention(result.code, result.step)
      return save({ phase: 'submit-ready', draft: result.draft })
    }
    if (state.phase === 'submit-ready') {
      await save({ phase: 'waiting', submitIntent: true })
      const result = await call('submit-canvas')
      if (!result.ok && result.acted === false) return save({ phase: 'submit-ready', submitIntent: false, errorCode: result.code, errorStep: result.step || '' })
      return state
    }
    const result = await call('observe-canvas')
    if (!result.ok) return attention(result.code, result.step)
    const observedURL = sessionURL(result.sessionURL)
    if (result.sessionURL && !observedURL || state.sessionURL && observedURL && state.sessionURL !== observedURL) return attention('canvas_uncertain')
    if (observedURL && !state.sessionURL) await save({ sessionURL: observedURL })
    if (result.ready) {
      if (!state.sessionURL) return attention('canvas_uncertain')
      return save({ phase: 'ready', errorCode: '', completedAt: io.now() })
    }
    if (result.openCanvas && !state.openIntent) { await save({ openIntent: true }); await call('open-canvas'); return state }
    if (result.needsSubmit && state.phase === 'selecting' && !state.submitIntent) return save({ phase: 'prepare-submit' })
    if (result.needsSubmit || result.needsSelection) return attention('canvas_uncertain')
    return save({ phase: 'waiting' })
  } catch (error) {
    if (error?.message === 'page_connection') return attention('page_connection', 'check-canvas')
    // A service worker/page/navigation interruption cannot erase a click intent.
    // Leave the operation in its persisted phase for read-only reconciliation.
    return state
  }
}

import { fetchRunUpdates } from '../../../api/workflow'
import type { ApiRunUpdate } from '../../../api/workflow'
import { openBrowserRunEvents } from '../../../api/workflowEvents'
import { ApiError } from '../../../api/http'

// Push is primary; a small 30s reconciliation also covers lost notifications,
// unsupported SSE, tab suspension and server restarts. Never submits a task.
export function subscribeBrowserRun(workflowId: string, runId: string, apply: (update: ApiRunUpdate) => void) {
  let stopped = false
  let version = 0, offset = 0, serial = 0, epoch = 0
  let fallbackTimer = 0, reconnectTimer = 0, retryDelay = 1000
  let lastAlive = Date.now()
  let initialFetchAttempted = false
  let closeStream: (() => void) | null = null
  let controller: AbortController | undefined

  function receive(update: ApiRunUpdate) {
    if (stopped || document.hidden) return
    serial++
    if (update.reset || update.version !== version) apply(update)
    version = update.version; offset = update.logOffset
    if (update.status !== 'running') cancel()
  }
  function close() {
    epoch++
    closeStream?.(); closeStream = null
  }
  function retry() {
    if (stopped || document.hidden || reconnectTimer) return
    reconnectTimer = window.setTimeout(() => { reconnectTimer = 0; connect() }, retryDelay)
    retryDelay = Math.min(retryDelay * 2, 30000)
  }
  function connect() {
    if (stopped || document.hidden || closeStream) return
    const generation = ++epoch
    lastAlive = Date.now()
    const connectedAt = lastAlive
    try {
      closeStream = openBrowserRunEvents(workflowId, runId, version, offset, {
        alive: () => {
          if (generation === epoch) {
            lastAlive = Date.now()
            if (lastAlive - connectedAt > 10000) retryDelay = 1000
          }
        },
        update: update => { if (generation === epoch) { retryDelay = 1000; receive(update) } },
        error: () => {
          if (generation !== epoch || stopped) return
          close(); retry()
          // Periodic reconciliation continues during an outage, without a
          // second HTTP request for every unsuccessful SSE reconnect.
          initialReconcile()
        },
      })
      if (!closeStream) initialReconcile()
    } catch { close(); retry(); initialReconcile() }
  }
  function initialReconcile() {
    if (!version && !initialFetchAttempted) { initialFetchAttempted = true; void reconcile() }
  }
  async function reconcile() {
    if (stopped || document.hidden || controller) return
    const pending = new AbortController(), before = serial
    controller = pending
    try {
      const update = await fetchRunUpdates(workflowId, runId, version, offset, pending.signal)
      // A GET started before a newer pushed update must not roll it back.
      if (!pending.signal.aborted && serial === before) receive(update)
    } catch (error) {
      if (!pending.signal.aborted && error instanceof ApiError && [401, 403, 404].includes(error.status)) cancel()
    } finally { if (controller === pending) controller = undefined }
  }
  function fallback() {
    if (stopped || document.hidden) return
    if (closeStream && Date.now() - lastAlive > 45000) { close(); connect() }
    void reconcile()
    fallbackTimer = window.setTimeout(fallback, 30000)
  }
  function suspend() {
    close()
    window.clearTimeout(reconnectTimer); reconnectTimer = 0
    window.clearTimeout(fallbackTimer)
    controller?.abort(); controller = undefined
  }
  function visibility() {
    suspend()
    if (!stopped && !document.hidden) {
      connect()
      fallbackTimer = window.setTimeout(fallback, 30000)
    }
  }
  function cancel() {
    stopped = true
    suspend()
    document.removeEventListener('visibilitychange', visibility)
  }
  document.addEventListener('visibilitychange', visibility)
  visibility()
  return cancel
}

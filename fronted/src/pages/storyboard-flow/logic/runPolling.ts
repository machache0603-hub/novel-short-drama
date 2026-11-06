import { fetchRunUpdates } from '../../../api/workflow'
import type { ApiRunUpdate } from '../../../api/workflow'
import { subscribeBrowserRun } from './browserRunSubscription'

// 单请求链：请求完成后再计时，隐藏页面暂停，取消后忽略已经抵达的旧响应。
export function pollRun(workflowId: string, runId: string, apply: (update: ApiRunUpdate) => void) {
  if (runId.startsWith('br_')) return subscribeBrowserRun(workflowId, runId, apply)
  let stopped = false
  let version = 0
  let offset = 0
  let timer = 0
  let controller: AbortController | undefined
  let busy = false
  async function tick() {
    if (stopped || busy || document.hidden) return
    busy = true
    controller = new AbortController()
    try {
      const update = await fetchRunUpdates(workflowId, runId, version, offset, controller.signal)
      if (stopped) return
      if (update.reset || update.version !== version) apply(update)
      version = update.version
      offset = update.logOffset
      if (update.status !== 'running') { cancel(); return }
    } catch {
      // 保留游标，网络恢复后可幂等重试。
    } finally {
      busy = false
      if (!stopped && !document.hidden) timer = window.setTimeout(tick, 900)
    }
  }
  function visibility() {
    window.clearTimeout(timer)
    if (!document.hidden) void tick()
  }
  function cancel() {
    stopped = true
    window.clearTimeout(timer)
    controller?.abort()
    document.removeEventListener('visibilitychange', visibility)
  }
  document.addEventListener('visibilitychange', visibility)
  void tick()
  return cancel
}

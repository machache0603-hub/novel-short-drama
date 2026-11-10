import { emptyBatchAnalysis } from './batchPromptRules'
import type { BatchPromptRule, BatchPromptAnalysis } from './batchPromptRules'

export function createBatchPromptAnalyzer(createWorker: () => Worker, delay = 180, budget = 1500) {
  let state: { request: BatchPromptRule | null; pending: boolean; result: BatchPromptAnalysis } = { request: null, pending: false, result: emptyBatchAnalysis() }
  const listeners = new Set<() => void>()
  let worker: Worker | undefined, timer: ReturnType<typeof setTimeout> | undefined, timeout: ReturnType<typeof setTimeout> | undefined, version = 0
  function cancel() { version++; clearTimeout(timer); clearTimeout(timeout); worker?.terminate(); worker = undefined }
  const emit = () => listeners.forEach(listener => listener())
  function analyze(request: BatchPromptRule) {
    cancel()
    const ticket = version
    state = { request, pending: true, result: emptyBatchAnalysis() }; emit()
    timer = setTimeout(() => {
      const finish = (result: BatchPromptAnalysis) => {
        if (version !== ticket) return
        cancel(); state = { request, pending: false, result }; emit()
      }
      try {
        worker = createWorker()
        timeout = setTimeout(() => finish(emptyBatchAnalysis('表达式匹配耗时过长，已停止分析。请减少重复通配或嵌套量词后重试。')), budget)
        worker.onmessage = event => finish(event.data)
        worker.onerror = event => { event.preventDefault(); finish(emptyBatchAnalysis('分段分析暂时不可用，请重试。')) }
        worker.postMessage(request)
      } catch { finish(emptyBatchAnalysis('分段分析暂时不可用，请重试。')) }
    }, delay)
  }
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    snapshot: () => state, analyze, cancel,
    dispose: () => { cancel(); listeners.clear() },
  }
}

import { analyzeBatchPrompts, emptyBatchAnalysis } from './batchPromptRules'
import type { BatchPromptRule } from './batchPromptRules'

self.onmessage = (event: MessageEvent<BatchPromptRule>) => {
  try { self.postMessage(analyzeBatchPrompts(event.data)) }
  catch { self.postMessage(emptyBatchAnalysis('分段分析失败，请简化表达式后重试。')) }
}

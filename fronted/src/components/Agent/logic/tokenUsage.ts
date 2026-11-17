import type { AgentMessage } from '../../../api/agent'

// 对话的 Token 用量（上游报告值，只作显示；计费以使用记录和钱包为准）。
// 上下文用量取最近一次有用量的调用（输入 + 输出），与模型上下文上限相比得出百分比；没有任何用量时不显示。
export interface TokenUsageView { known: boolean; calls: number; unknownCalls: number; input: number; output: number; context: number; maxContext: number; percent: number | null; label: string; title: string; dash: string; high: boolean }
/** 圆环周长（半径 7）。 */
export const RING = 2 * Math.PI * 7

export function compactTokens(value: number) {
  if (value < 1000) return String(value)
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`
  return `${(value / 1_000_000).toFixed(1)}M`
}

export function tokenUsage(messages: readonly AgentMessage[], maxContext: number): TokenUsageView {
  let calls = 0, unknownCalls = 0, input = 0, output = 0, context = 0
  for (const message of messages) {
    const call = message.modelCall
    if (!call) continue
    if (call.inputTokens == null && call.outputTokens == null) { unknownCalls++; continue }
    calls++
    input += call.inputTokens ?? 0
    output += call.outputTokens ?? 0
    context = (call.inputTokens ?? 0) + (call.outputTokens ?? 0)
  }
  const limit = maxContext > 0 ? maxContext : 0
  const percent = calls && limit ? Math.min(100, Math.round(context / limit * 100)) : null
  const label = percent !== null ? `${percent}%` : compactTokens(input + output)
  const lines = [
    `本次对话 Token：输入 ${input.toLocaleString('zh-CN')} · 输出 ${output.toLocaleString('zh-CN')}（${calls} 次调用）`,
    limit ? `当前上下文约 ${context.toLocaleString('zh-CN')} / ${limit.toLocaleString('zh-CN')}（${percent ?? 0}%）` : `当前上下文约 ${context.toLocaleString('zh-CN')}`,
    unknownCalls ? `另有 ${unknownCalls} 次调用上游未报告用量` : '',
    '用量来自上游报告，费用以钱包为准',
  ].filter(Boolean)
  const filled = percent === null ? RING * 0.25 : RING * percent / 100
  return { known: calls > 0, calls, unknownCalls, input, output, context, maxContext: limit, percent, label, title: lines.join('\n'), dash: `${filled.toFixed(2)} ${RING.toFixed(2)}`, high: (percent ?? 0) >= 80 }
}

// 对话费用明细的展示换算与“费用问题反馈”模板。金额与状态全部来自服务器（钱包为准），这里不计算或推断扣费。
import type { AgentCallBilling, AgentModel, AgentThread, AgentThreadBilling } from '../../../api/agent'
import { settlementText } from '../../../utils/billing'

export const yuan = (micros?: number) => micros == null ? '—' : `¥${(micros / 1000000).toFixed(6)}`

const CHARGE: Record<AgentCallBilling['chargeStatus'], string> = {
  settled: '已结算', pending: '待核对（预留）', refunded: '已退款', not_billed: '未扣费', none: '无网站扣费',
}

export interface BillingRow {
  key: string
  title: string
  time: string
  model: string
  recorded: string
  wallet: string
  usage: string
  ids: string
  issues: string[]
}

function modelName(ref: string, models: AgentModel[]) {
  const item = models.find(model => model.ref === ref)
  return item?.name || ref
}
const sourceLabel = (source: string) => source === 'user' ? '我的模型' : '网站模型'

function walletText(b?: AgentCallBilling) {
  if (!b) return '未取得钱包状态'
  const label = CHARGE[b.chargeStatus]
  if (b.chargeStatus === 'settled') return `${label} ${yuan(b.actualMicros)}（预留 ${yuan(b.quoteMicros)}）`
  if (b.chargeStatus === 'pending') return `${label} ${yuan(b.quoteMicros)}`
  if (b.chargeStatus === 'refunded') return `${label} ${yuan(b.refundedMicros)}`
  return label
}

function usageText(b?: AgentCallBilling) {
  if (b?.billing) return settlementText(b.billing)
  if (!b || !b.recordFound) return '没有使用记录'
  const parts = []
  if (b.inputTokens != null || b.outputTokens != null) parts.push(`输入 ${b.inputTokens ?? '未知'} · 输出 ${b.outputTokens ?? '未知'} Token`)
  else parts.push('上游未报告用量')
  if (b.cacheCreationTokens != null || b.cacheReadTokens != null) parts.push(`其中缓存写入 ${b.cacheCreationTokens ?? 0} · 读取 ${b.cacheReadTokens ?? 0}`)
  if (b.pricingMode === 'per_token') parts.push(`单价 输入 ¥${b.inputPrice}/M · 输出 ¥${b.outputPrice}/M`)
  if (b.recomputedMicros != null) parts.push(`按快照重算 ${yuan(b.recomputedMicros)}`)
  return parts.join('；')
}

// 所在消息已按 200 条上限裁剪、仍待核对的调用没有提问序号，标为“早期消息（已裁剪）”。
const callTitle = (call: AgentThreadBilling['calls'][number]) => call.trimmed ? `早期消息（已裁剪）· 第 ${call.round} 次模型调用` : `第 ${call.turn} 次提问 · 第 ${call.round} 次模型调用`

export function billingRows(report: AgentThreadBilling, models: AgentModel[]): BillingRow[] {
  return report.calls.map(call => ({
    key: call.messageId || call.usageId || `${call.at}-${call.round}`,
    title: callTitle(call),
    time: new Date(call.at).toLocaleString(),
    model: `${modelName(call.model, models)}（${sourceLabel(call.source)}）`,
    recorded: call.source === 'user' ? '不扣本站余额' : `${yuan(call.recordedMicros)}${call.recordedPending ? '（待核对）' : ''}`,
    wallet: call.source === 'user' ? CHARGE[call.billing?.chargeStatus ?? 'none'] : walletText(call.billing),
    usage: usageText(call.billing),
    ids: call.usageId ? `使用记录 ${call.usageId}${call.billing?.chargeId ? ` · 扣费 ${call.billing.chargeId}` : ''}` : '无调用编号',
    issues: call.issues ?? [],
  }))
}

export function billingSummary(report: AgentThreadBilling) {
  const r = report.recorded
  const lines = [`对话记入：已结算 ${yuan(r.settledMicros)} · 待核对 ${yuan(r.pendingMicros)}${r.unsplitMicros ? ` · 历史未拆分 ${yuan(r.unsplitMicros)}` : ''}，合计 ${yuan(r.costMicros)}`]
  if (r.trimmedMicros) lines.push(`其中已裁剪的早期消息记入 ${yuan(r.trimmedMicros)}（只计入总额，仍待核对的调用单独列出）`)
  if (r.unlinkedPendingMicros) lines.push(`没有调用编号、无法自动核实的待核对 ${yuan(r.unlinkedPendingMicros)}（保持原值）`)
  if (report.wallet) lines.push(`钱包当前：余额 ¥${report.wallet.balance} · 可用 ¥${report.wallet.available} · 预留（含待核对）¥${report.wallet.held}`)
  return lines
}

/**
 * 费用问题反馈模板：自动填入编号、模型、轮次与金额，用户补充发生时间、预期与实际金额；
 * 不包含提示词、对话正文、Key 或签名地址。
 */
export function reportTemplate(report: AgentThreadBilling, thread: Pick<AgentThread, 'messages'>, models: AgentModel[], timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const offset = -new Date().getTimezoneOffset() / 60
  const usedModels = [...new Set(report.calls.map(call => `${modelName(call.model, models)}（${sourceLabel(call.source)}，引用 ${call.model}）`))]
  const ids = report.calls.filter(call => call.usageId).map(call => `- ${new Date(call.at).toLocaleString()} ${callTitle(call)}：使用记录 ${call.usageId}${call.billing?.chargeId ? `，扣费 ${call.billing.chargeId}` : ''}`)
  const toolRounds = report.calls.some(call => call.round > 1)
  const switched = new Set(report.calls.map(call => call.model)).size > 1
  const interrupted = thread.messages.some(message => message.role === 'assistant' && message.status && message.status !== 'done')
  const issues = [...report.issues, ...report.calls.flatMap(call => call.issues ?? [])]
  return [
    '【智能助手费用问题反馈】',
    `发生时间和时区：（请填写，例如 2026-11-17 14:30）；本机时区 ${timeZone}（UTC${offset >= 0 ? '+' : ''}${offset}）`,
    `对话 ID：${report.threadId}`,
    `模型名称和来源：${usedModels.join('、') || '（无）'}`,
    `模型分组或路由：${[...new Set(report.calls.map(call => call.model))].join('、') || '（无）'}`,
    '使用记录或扣费编号：',
    ...(ids.length ? ids : ['- （本对话没有带编号的调用）']),
    '预期金额：（请填写）',
    `实际金额：（请填写你看到的金额）；${billingSummary(report).join('；')}`,
    `是否经过工具续轮：${toolRounds ? '是' : '否'}；停止或断线：${interrupted ? '有' : '未发现'}；模型切换：${switched ? '是' : '否'}`,
    `诊断发现：${issues.length ? issues.join('；') : '未发现不一致'}`,
  ].join('\n')
}

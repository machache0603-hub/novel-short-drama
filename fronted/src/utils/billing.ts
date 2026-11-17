import type { BillingSettlement, PriceDescription } from '../types/billing'
import type { Usage, WalletFunds } from '../api/wallet'

export function refundLabel(usage: Usage | undefined, money: (value: string) => string) {
  if (usage?.status === 'refunded') return `已退还 ${money(usage.refundedCost ?? '0')}`
  if (usage?.status === 'not_billed') return '未扣费'
  if (usage?.status === '退款待处理') return '退款待处理'
  return undefined
}

/** 仅格式化服务器金额，费用合计、舍入与正式报价由后端负责。 */
export function microsText(value?: number) {
  if (value === undefined || !Number.isSafeInteger(value)) return '未知'
  const n = BigInt(value), abs = n < 0n ? -n : n
  return `¥${n < 0n ? '-' : ''}${abs / 1000000n}.${String(abs % 1000000n).padStart(6, '0')}`
}
export const metricLabels: Record<string, string> = { invocation_count: '成功逻辑调用', input_tokens_total: '输入 Token', output_tokens_total: '输出 Token', requested_duration_ms: '请求时长（毫秒）', output_duration_ms: '输出时长（毫秒）', provider_billed_duration_ms: '上游计费时长（毫秒）' }
export function descriptionText(description?: PriceDescription) { return description ? [description.label, description.detail].filter(Boolean).join('；') : '未提供价格说明，请以任务正式报价为准' }
const stateNames: Record<string, string> = { reserved: '已预留（尚未扣款）', settled: '已结算', released: '已释放预留（未扣款）', partially_refunded: '部分退款', refunded: '已退款' }
export function fundsText(funds: WalletFunds) { return `${stateNames[funds.state] ?? '资金状态待确认'} · 预留 ${microsText(funds.reservedMicros)} · 已扣 ${microsText(funds.debitedMicros)} · 已退 ${microsText(funds.refundedMicros)} · 授权上限 ${microsText(funds.authorizedMicros)}` }
const reviewReasons: Record<string, string> = { reservation_rejected: '预留明确被拒绝，任务未派发，未扣费且不会自动重试预留', authorization_reservation_rejected: '差额预留未成功，未额外扣款，请核对原账单', exceeds_authorization: '实际费用超过原授权，请确认差额授权后结算', wallet_action_pending: '本地资金动作未完成，请管理员核对原账单', final_usage_missing: '缺少价格方案要求的最终用量，请核对原调用', interrupted_after_dispatch: '派发后连接中断，请核对原调用，不要重新提交', receipt_conflict_after_wallet_intent: '用量回执存在冲突，请管理员核对' }
export function settlementText(value?: BillingSettlement) {
  if (!value) return ''
  const status = ({ rejected: '未受理（未扣费）', ready: '计价完成，待结算', settled: '已结算', reserved: '已预留', reservation_intent: '正在预留', dispatched: '已派发，预留中', refund_pending: '退款待处理', review: '待核对', released: '已释放预留', exempt: '不收费', refunded: '已退款' } as Record<string, string>)[value.status] ?? '费用状态待确认'
  const parts = [status, value.payer === 'user_owned' ? '本人渠道，不扣本站余额' : value.payer === 'platform' ? '平台承担' : '本站账单']
  if (value.result) parts.push(`${value.payer === 'user_owned' ? '个人参考估算' : '统一计价'} ${microsText(value.result.totalMicros)}${value.payer === 'user_owned' ? '（非上游实际账单）' : ''}`)
  if (value.quote) {
    const q = value.quote, policy = q.version.policy
    parts.push(`预计 ${q.estimateKnown === false ? '未知' : microsText(q.estimatedMicros)} · ${value.status === 'rejected' ? '计划预留（未生效）' : '预留'} ${microsText(q.reservedMicros)} · 原授权上限 ${microsText(q.authorizedMicros)} · 价格版本 ${q.version.id}`)
    if (Object.keys(q.specification ?? {}).length) parts.push(`冻结规格 ${Object.entries(q.specification).map(([key, v]) => `${key}=${v}`).join('、')}`)
    if (policy) parts.push(`${policy.success === 'logical_success' ? '成功逻辑调用计费' : '兼容终态政策'} · 隐藏辅助调用${policy.auxiliary === 'platform' ? '由平台承担' : '由用户承担'} · 落盘失败${policy.storageFailure === 'refund' ? '退款' : '收费'}`)
  }
  if (value.reviewReason && value.status === 'review') parts.push(reviewReasons[value.reviewReason] ?? '计量或账务信息需要核对，请联系管理员并提供原调用编号')
  for (const line of value.result?.lines ?? []) parts.push(`${metricLabels[line.metric] ?? line.metric}：实际 ${line.actualQuantity}，计费 ${line.billableQuantity} / ${line.basis} × ${microsText(line.rateMicros)} = ${microsText(line.amountMicros)}`)
  return parts.join('；')
}

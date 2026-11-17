import type { BillingSettlement } from '../types/billing'
import type { WalletFunds } from '../api/wallet'

export function microsText(value?: number) {
  if (value === undefined || !Number.isSafeInteger(value)) return '未知'
  const n = BigInt(value), abs = n < 0n ? -n : n
  return `¥${n < 0n ? '-' : ''}${abs / 1000000n}.${String(abs % 1000000n).padStart(6, '0')}`
}
const stateNames: Record<string, string> = { reserved: '已预留（尚未扣款）', settled: '已结算', released: '已释放预留（未扣款）', partially_refunded: '部分退款', refunded: '已退款' }
export function fundsText(funds: WalletFunds) { return `${stateNames[funds.state] ?? funds.state} · 预留 ${microsText(funds.reservedMicros)} · 已扣 ${microsText(funds.debitedMicros)} · 已退 ${microsText(funds.refundedMicros)} · 授权上限 ${microsText(funds.authorizedMicros)}` }
const metrics: Record<string, string> = { invocation_count: '成功逻辑调用次数', input_tokens_total: '输入 Token', output_tokens_total: '输出 Token', requested_duration_ms: '请求生成时长（毫秒）', output_duration_ms: '输出媒体时长（毫秒）', provider_billed_duration_ms: '上游计费时长（毫秒）' }
export function billingStatusLabel(status: string) { return status === 'rejected' ? '未受理（未扣费）' : status }
export function billingReviewReason(reason?: string) { return ({ reservation_rejected: '预留明确被拒绝，未派发、未扣费，不自动回放预留', authorization_reservation_rejected: '差额预留未成功，未额外扣款，原账单保留' } as Record<string, string>)[reason ?? ''] ?? reason ?? '' }
export function settlementFields(value: BillingSettlement) {
  const fields = [{ label: '计费身份', value: `${value.operationId} / ${value.invocationId} / ${value.attemptId}` }, { label: '执行 / 用量 / 结算', value: `${value.executionStatus} / ${value.usageStatus} / ${billingStatusLabel(value.status)}` }, { label: '费用归属', value: value.payer === 'user_owned' ? '本人渠道，不扣本站余额' : value.payer === 'platform' ? '平台承担' : '本站钱包' }]
  if (value.quote) fields.push({ label: '冻结价格版本', value: `${value.quote.version.id} · ${value.quote.version.semantics}` }, { label: '预计 / 预留 / 授权上限', value: `${value.quote.estimateKnown === false ? '未知' : microsText(value.quote.estimatedMicros)} / ${microsText(value.quote.reservedMicros)} / ${microsText(value.quote.authorizedMicros)}` })
  if (value.quote) {
    const q = value.quote, policy = q.version.policy
    fields.push({ label: '冻结规格', value: Object.entries(q.specification ?? {}).map(([key, v]) => `${key}=${v}`).join('、') || '无规格条件' })
    if (policy) fields.push({ label: '冻结收费规则', value: `${policy.success} · 落盘失败 ${policy.storageFailure} · 辅助调用 ${policy.auxiliary} · 合计舍入 ${policy.settlementRounding} · 预留 ${policy.reservationRounding}` })
    for (const item of q.version.items ?? []) fields.push({ label: `数量规则 ${item.id}`, value: `步长 ${item.step ?? 1}，最小计费量 ${item.minimum ?? 0}，基础单位 ${item.metric}` })
  }
  if (value.result) {
    fields.push({ label: value.payer === 'user_owned' ? '个人参考估算（非上游实际账单）' : '统一计价结果', value: `${microsText(value.result.totalMicros)} · ${value.result.status}` }, { label: '计算指纹', value: value.result.fingerprint })
    for (const line of value.result.lines) fields.push({ label: `明细 ${line.itemId}`, value: `${metrics[line.metric] ?? line.metric}，实际 ${line.actualQuantity}，计费 ${line.billableQuantity} / ${line.basis} × ${microsText(line.rateMicros)} = ${microsText(line.amountMicros)}` })
  }
  if (value.reviewReason) fields.push({ label: value.status === 'rejected' ? '未受理原因' : '待核对原因', value: billingReviewReason(value.reviewReason) })
  const cost = value.cost
  if (cost) fields.push({ label: '渠道成本状态', value: cost.status }, { label: '公开参考 / 规则预计 / 可靠实际成本', value: `${microsText(cost.referenceMicros)} / ${microsText(cost.estimatedMicros)} / ${microsText(cost.actualMicros)}` })
  return fields
}

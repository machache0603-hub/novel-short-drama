import type { UsageRecord, UsageTotal, UsageWindow } from '../../../../api/usageRecords'
import type { BillingLine } from '../../../../types/billing'
import { microsText } from '../../../../utils/billing.ts'
import { videoChannels } from './filters.ts'

export function usageQuantity(value?: number) {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('zh-CN') : '—'
}

export function mediaSeconds(value?: number) {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0
    ? `${(value / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 3 })} 秒` : '—'
}

export function channelLabel(value?: string) {
  return videoChannels.find(channel => channel.value === (value || 'unknown'))?.label ?? '渠道未记录'
}

const paymentLabels: Record<string, string> = {
  settled: '已结算', refunded: '已退款', not_billed: '未扣费',
  pending: '待结算', review: '待核对', not_recorded: '未记录',
  user_owned: '个人渠道 · 本站未扣费', platform: '平台承担', not_applicable: '不涉及费用',
}

export function paymentLabel(status: string) { return paymentLabels[status] ?? '未记录' }

export function recordedPayment(record: UsageRecord) {
  const payment = record.report?.payment
  if (!payment) return null
  return {
    label: paymentLabel(payment.status),
    status: payment.status,
    amount: payment.netMicros === undefined ? '' : microsText(payment.netMicros),
    refund: payment.refundedMicros === undefined ? '' : microsText(payment.refundedMicros),
    reservation: payment.reservedQuoteMicros === undefined ? '' : microsText(payment.reservedQuoteMicros),
  }
}

const metrics: Record<string, string> = {
  invocation_count: '有效调用',
  input_tokens_total: '输入 Token（含缓存）', ordinary_input_tokens: '普通输入 Token',
  cache_read_tokens: '缓存读取 Token', cache_creation_tokens: '缓存写入 Token',
  output_tokens_total: '输出 Token',
  requested_duration_ms: '请求时长（毫秒）', output_duration_ms: '成片时长（毫秒）',
  provider_billed_duration_ms: '上游计费时长（毫秒）', legacy_reported_cost_micros: '兼容回执',
}

const durationMetrics = ['requested_duration_ms', 'output_duration_ms', 'provider_billed_duration_ms']
const tokenMetrics = ['input_tokens_total', 'ordinary_input_tokens', 'output_tokens_total', 'cache_read_tokens', 'cache_creation_tokens']

export function receiptLineName(line: BillingLine) { return metrics[line.metric] ?? line.metric }

export function receiptLineRate(line: BillingLine & { unitRateYuan?: string }) {
  const yuan = line.unitRateYuan ? `¥${line.unitRateYuan}` : microsText(line.rateMicros)
  if (line.metric === 'invocation_count' && line.basis === 1) return `${yuan}/次`
  if (durationMetrics.includes(line.metric) && line.basis === 1000) return `${yuan}/秒`
  if (tokenMetrics.includes(line.metric) && line.basis === 1000000) return `${yuan}/百万 Token`
  return `${yuan} / ${usageQuantity(line.basis)} 基础单位`
}

export function recordedUnitPrice(record: UsageRecord) {
  if (record.report?.payment.status === 'user_owned' || record.report?.payment.status === 'platform') return '—'
  const receipt = record.usage
  const lines = receipt?.billing?.result?.lines
  if (lines?.length === 1) return receiptLineRate(lines[0])
  if (lines?.length) return '多项计费'
  if (receipt?.unitPrice && receipt.pricingMode === 'per_second') return `¥${receipt.unitPrice}/秒`
  if (receipt?.unitPrice && receipt.pricingMode === 'per_request') return `¥${receipt.unitPrice}/次`
  return '—'
}

export function summaryMetrics(category: string, stats?: UsageWindow) {
  const count = (label: string, number?: number) => ({ label, value: usageQuantity(number), coverage: '' })
  const recorded = (label: string, total?: UsageTotal, display = usageQuantity, denominator = stats?.records) => ({
    label,
    value: total?.reported ? display(total.total) : '—',
    coverage: denominator && total && total.reported < denominator ? `${total.reported}/${denominator} 条有记录` : '',
  })
  const money = [recorded('本站净扣费', stats?.netMicros, microsText), recorded('已退款', stats?.refundedMicros, microsText), count('待核对', stats?.review)]
  switch (category) {
    case 'text': return [
      count('模型请求', stats?.records), recorded('总 Token', stats?.totalTokens),
      recorded('输入（含缓存）', stats?.inputTokens), recorded('输出', stats?.outputTokens),
      recorded('缓存读取', stats?.cacheReadTokens), recorded('缓存写入', stats?.cacheWriteTokens),
      ...money,
    ]
    case 'image': return [count('提交数', stats?.records), count('成功数', stats?.succeeded), count('已生成图片', stats?.images.total), ...money]
    case 'video': return [
      count('提交数', stats?.records), count('成功数', stats?.succeeded),
      recorded('成功请求总时长', stats?.successRequestMs, mediaSeconds, stats?.succeeded),
      recorded('成片总时长', stats?.outputMs, mediaSeconds, stats?.succeeded), ...money,
    ]
    case 'system': return [count('记录数', stats?.records), count('提交被拒绝', stats?.rejected), count('画布保存失败', stats?.saveFailed)]
    default: return [count('记录数', stats?.records), count('成功数', stats?.succeeded), ...money]
  }
}

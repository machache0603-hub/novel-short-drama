import type { Usage } from '../../../api/wallet'
import { microsText, refundLabel, settlementText } from '../../../utils/billing'
export function taskUsage(usage?: Usage) {
 const money = (value: string) => `¥${value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value}`
 const cost = refundLabel(usage, money) ?? (usage?.settled && usage.actualCost != null ? money(usage.actualCost) : usage?.estimatedCost != null ? `预计 ${money(usage.estimatedCost)}` : (usage?.status === '待核对' || (usage?.pricingMode === 'per_token' && usage.status === 'succeeded' && !usage.settled)) ? '费用待核对' : usage ? '费用未返回' : '—')
 const inputTokens = usage?.inputTokens ?? 0
 const outputTokens = usage?.outputTokens ?? 0
 const hasBreakdown = usage?.inputTokens != null || usage?.outputTokens != null
 const count = usage?.tokens ?? (hasBreakdown ? inputTokens + outputTokens : undefined)
 const tokens = count != null && Number.isSafeInteger(count) && count >= 0 ? `${count.toLocaleString()} token` : ''
 const configured = usage?.pricingMode === 'per_second' ? `按请求时长计费：¥${usage.unitPrice} / 秒 × ${usage.durationSec ?? '待核对'} 秒` : usage?.pricingMode === 'per_token' ? `按模型价格计费：输入 ¥${usage.inputPrice} / 百万 Token，输出 ¥${usage.outputPrice} / 百万 Token` : '按管理员配置的模型每次价格计费，非服务商单次账单'
 const refundTitle = usage?.status === 'refunded' ? '生成失败，已扣金额已退回余额，本次实际消费为 ¥0' : usage?.status === 'not_billed' ? '生成未完成，未扣费，余额占用已释放' : usage?.status === '退款待处理' ? '生成失败，退款尚未完成，请稍后查看余额流水' : undefined
 const title = [settlementText(usage?.billing) || refundTitle || (usage?.costSource === 'configured_price' ? configured : usage?.settled ? '实际消费' : usage?.estimatedCost != null ? '服务商预估费用，最终以实际结算为准' : '服务商尚未返回费用'), tokens || '接口未返回 token 用量', usage?.taskId].filter(Boolean).join(' · ')
 const billing = usage?.billing
 const normalizedCost = billing?.status === 'rejected' ? '未受理（未扣费）' : billing?.payer === 'user_owned' ? '不扣本站余额' : billing?.payer === 'platform' ? '平台承担' : billing?.status === 'refunded' ? refundLabel(usage, money) ?? '已退款' : billing?.status === 'refund_pending' ? '退款待处理' : billing?.status === 'released' ? '未扣费（已释放预留）' : billing?.status === 'review' || billing?.result?.status === 'review' ? '费用待核对' : billing && ['reserved', 'reservation_intent', 'dispatched'].includes(billing.status) ? `预留 ${microsText(billing.quote?.reservedMicros)}` : billing?.result && billing.result.status !== 'review' ? microsText(billing.result.totalMicros) : undefined
 return { cost: normalizedCost ?? cost, tokens, title }
}

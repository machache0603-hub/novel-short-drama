import type { Usage } from '../../../api/wallet'
export function taskUsage(usage?: Usage) {
 const money = (value: string) => `¥${value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value}`
 const cost = usage?.settled && usage.actualCost != null ? money(usage.actualCost) : usage?.estimatedCost != null ? `预计 ${money(usage.estimatedCost)}` : (usage?.status === '待核对' || (usage?.pricingMode === 'per_token' && usage.status === 'succeeded' && !usage.settled)) ? '费用待核对' : usage ? '费用未返回' : '—'
 const inputTokens = usage?.inputTokens ?? 0
 const outputTokens = usage?.outputTokens ?? 0
 const hasBreakdown = usage?.inputTokens != null || usage?.outputTokens != null
 const count = usage?.tokens ?? (hasBreakdown ? inputTokens + outputTokens : undefined)
 const tokens = count != null && Number.isSafeInteger(count) && count >= 0 ? `${count.toLocaleString()} token` : ''
 const configured = usage?.pricingMode === 'per_token' ? `按模型价格计费：输入 ¥${usage.inputPrice} / 百万 Token，输出 ¥${usage.outputPrice} / 百万 Token` : '按管理员配置的模型每次价格计费，非服务商单次账单'
 const title = [usage?.costSource === 'configured_price' ? configured : usage?.settled ? '实际消费' : usage?.estimatedCost != null ? '服务商预估费用，最终以实际结算为准' : '服务商尚未返回费用', tokens || '接口未返回 token 用量', usage?.taskId].filter(Boolean).join(' · ')
 return { cost, tokens, title }
}

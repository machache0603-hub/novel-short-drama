import type { Usage } from '../api/wallet'

export function refundLabel(usage: Usage | undefined, money: (value: string) => string) {
  if (usage?.status === 'refunded') return `已退还 ${money(usage.refundedCost ?? '0')}`
  if (usage?.status === 'not_billed') return '未扣费'
  if (usage?.status === '退款待处理') return '退款待处理'
  return undefined
}

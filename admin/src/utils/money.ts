// 金额与扣费状态展示（后台余额、兑换码、用户详情共用）。
import type { RedeemCode, Usage } from '../api/wallet'

export const adminMoney = (n: string) => `¥${n.includes('.') ? n.replace(/0+$/, '').replace(/\.$/, '') : n}`

export function adminChargeStatus(usage: Usage) {
  if (usage.status === 'refunded') return `已退还 ${adminMoney(usage.refundedCost ?? '0')}`
  if (usage.status === 'not_billed') return '未扣费'
  if (usage.status === '退款待处理') return '退款待处理'
  return usage.settled ? `已结算 ${adminMoney(usage.actualCost || '0')}` : usage.status || '待核对'
}

export type CodeStateKey = 'unused' | 'redeemed' | 'disabled' | 'expired'

export function codeStateKey(c: RedeemCode, now = Date.now()): CodeStateKey {
  if (c.usedBy) return 'redeemed'
  if (c.disabled) return 'disabled'
  if (c.expiresAt && Date.parse(c.expiresAt) <= now) return 'expired'
  return 'unused'
}

export const codeState = (c: RedeemCode) => c.usedBy ? `已兑换 · 用户 ${c.usedBy}` : c.disabled ? '已停用' : c.expiresAt && Date.parse(c.expiresAt) <= Date.now() ? '已过期' : '未使用'

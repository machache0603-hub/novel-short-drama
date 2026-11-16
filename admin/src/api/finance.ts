// 【接口契约，后端未实现】收入与消费统计。金额为人民币元的十进制字符串，与钱包接口一致。
// 说明见 docs/admin-console-contracts.md。
import { request } from './http'

export type FinanceDays = 7 | 30 | 90

export interface FinanceTotals {
  recharge: string
  redeem: string
  consumption: string
  refund: string
  net: string
  payingUsers: number
  chargedRequests: number
}

export interface FinanceDay {
  date: string // YYYY-MM-DD，北京时间
  income: string // 充值 + 兑换
  consumption: string
  refund: string
}

export interface FinanceSummary {
  from: string
  to: string
  currency: string
  totals: FinanceTotals
  previous?: FinanceTotals
  trend: FinanceDay[]
  byModel: { model: string; kind: 'text' | 'image' | 'video'; amount: string; count: number }[]
  topUsers: { userId: number; nickname: string; amount: string; count: number }[]
}

export const fetchFinanceSummary = (days: FinanceDays, signal?: AbortSignal) =>
  request<FinanceSummary>(`/api/admin/finance/summary?days=${days}`, { signal, cache: 'no-store' })

export const financeExportURL = (days: FinanceDays) => `/api/admin/finance/export?days=${days}`

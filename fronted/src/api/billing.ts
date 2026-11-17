import { request } from './http'
import type { BillingRecord, BillingRecordPage, BillingResult, PriceEvaluation } from '../types/billing'

/** 只读个人参考价试算；后端拒绝本站零售/成本作用域，不操作钱包。 */
export function previewPersonalPrice(value: PriceEvaluation) { return request<BillingResult>('/api/billing/preview', { method: 'POST', body: JSON.stringify(value) }) }
export async function listBillingSettlements(page = 1, signal?: AbortSignal) {
  const data = await request<BillingRecordPage>(`/api/billing/settlements?page=${page}&pageSize=20`, { signal })
  if (!data || !Array.isArray(data.list)) throw new Error('计价明细暂不可用，余额和历史流水仍可查看')
  return data
}
export function authorizeBillingSettlement(id: string, fingerprint: string, additionalMicros: number, idempotencyKey: string) { return request<BillingRecord>(`/api/billing/settlements/${encodeURIComponent(id)}/authorize`, { method: 'POST', body: JSON.stringify({ fingerprint, additionalMicros, idempotencyKey }) }) }

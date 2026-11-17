import { request } from './http'
import type { BillingMetric, BillingRecord, BillingRecordPage, BillingResult, PriceEvaluation, PriceRow, PriceVersion } from '../types/billing'

const endpoint = '/api/admin/billing'
export function listBillingPrices(signal?: AbortSignal) { return request<{ list: PriceRow[]; metrics: BillingMetric[] }>(`${endpoint}/prices`, { signal }) }
export function getBillingPrice(subject: string) { return request<PriceRow>(`${endpoint}/prices/${encodeURIComponent(subject)}`) }
export function saveBillingDraft(subject: string, revision: string, draft: PriceVersion) { return request<PriceRow>(`${endpoint}/prices/${encodeURIComponent(subject)}`, { method: 'PUT', body: JSON.stringify({ revision, draft }) }) }
export function publishBillingPrice(subject: string, revision: string) { return request<PriceRow>(`${endpoint}/prices/${encodeURIComponent(subject)}/publish`, { method: 'POST', body: JSON.stringify({ revision }) }) }
export function previewBillingPrice(value: PriceEvaluation) { return request<BillingResult>(`${endpoint}/preview`, { method: 'POST', body: JSON.stringify(value) }) }
export function listBillingSettlements(page: number, status: string, q: string, signal?: AbortSignal) { return request<BillingRecordPage>(`${endpoint}/settlements?${new URLSearchParams({ page: String(page), pageSize: '20', status, q })}`, { signal }) }
export function reviewBillingSettlement(record: BillingRecord, action: string, reason: string) { return request<BillingRecord>(`${endpoint}/settlements/${record.userId}/${encodeURIComponent(record.id)}/review`, { method: 'POST', body: JSON.stringify({ fingerprint: record.fingerprint, action, reason }) }) }

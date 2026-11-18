import { request } from './http'
import type { BillingSettlement } from '../types/billing'

export interface UsageReceipt {
  billing?: BillingSettlement
	resolution?: string
  taskId?: string
  status?: string
  estimatedCost?: string
  actualCost?: string
  refundedCost?: string
  settled: boolean
  tokens?: number
  inputTokens?: number
  outputTokens?: number
  durationSec?: number
  pricingMode?: string
  unitPrice?: string
  inputPrice?: string
  outputPrice?: string
  costSource?: string
}

export interface UsageRecord {
  id: string
  requestId?: string
  userId: number
  userName: string
  kind: string
  title: string
  model?: string
  provider?: string
  workflowId?: string
  nodeId?: string
  runId?: string
  status: string
  createdAt: string
  startedAt?: string
  finishedAt?: string
  durationMs: number
  error?: string
  usage?: UsageReceipt
  walletTracked: boolean
  historical?: boolean
	internalReason?: string
	imageDelivery?: { state: string; reason?: string; sha256?: string; failures: number; canRetry: boolean; canRefund: boolean }
  events?: { time: string; level: string; message: string }[]
  executionMode?: string
  progress?: { phase: string; label: string; percent?: number; updatedAt: string; queue?: { position: number; total: number }; generationStartedAt?: string; generationElapsedMs?: number; generationAverageMs?: number }
  browser?: { connectionName: string; lastSeen?: string; canvasSaved: boolean; submissionStarted: boolean; referenceCount: number; referenceTimings?: ReferenceTiming[] }
  canvas?: CanvasUsage
  report?: UsageRecordReport
}

export interface UsageRecordReport {
  category: string
  channel?: string
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  totalTokens?: number
  images?: number
  requestedMs?: number
  outputMs?: number
  billedMs?: number
  payment: {
    status: string
    netMicros?: number
    refundedMicros?: number
    reservedQuoteMicros?: number
  }
}

export interface UsageTotal {
  total: number
  reported: number
}

export interface UsageWindow {
  from: string
  records: number
  succeeded: number
  rejected: number
  saveFailed: number
  review: number
  inputTokens: UsageTotal
  outputTokens: UsageTotal
  cacheReadTokens: UsageTotal
  cacheWriteTokens: UsageTotal
  totalTokens: UsageTotal
  images: UsageTotal
  outputMs: UsageTotal
  successRequestMs: UsageTotal
  netMicros: UsageTotal
  refundedMicros: UsageTotal
}

export interface UsageSummary {
  asOf: string
  day: UsageWindow
  month: UsageWindow
  models: string[]
}

export interface CanvasUsage {
  logVersion?: number
  snapshotOnly?: boolean
  connectionId?: string
  connectionName?: string
  runtime?: string
  clientVersion?: string
  checkpointStage?: string
  submission: string
  submissionGranted?: boolean
  paused?: boolean
  referenceCount: number
  uploadedCount: number
  registeredCount: number
  taskIds?: { canvas_id?: string; canvas_sub_id?: string }
  diagnostic?: { stage?: string; httpStatus?: number; businessCode?: number; assetStatus?: number; taskCode?: number; assetCode?: number; referenceTimings?: ReferenceTiming[] }
}

export interface ReferenceTiming {
  assetId: string
  sha256: string
  referenceIndex: number
  bytes: number
  downloadMs?: number
  pageTransferMs?: number
  pageValidationMs?: number
  sdkUploadMs?: number
  authorizationMs?: number
  serverUploadMs?: number
  bindingMs?: number
}

export interface UsageFilters {
  query: string
  userId: string
  kind: string
  status: string
  from: string
  to: string
  category?: string
  model?: string
  channel?: string
  period?: string
}

export interface UsagePage {
  list: UsageRecord[]
  total: number
  page: number
  pageSize: number
}

function usageParameters(filters: UsageFilters) {
  const params = new URLSearchParams()
  if (filters.query.trim()) params.set('q', filters.query.trim())
  if (filters.userId) params.set('userId', filters.userId)
  if (filters.kind) params.set('kind', filters.kind)
  if (filters.status) params.set('status', filters.status)
  if (filters.category) params.set('category', filters.category)
  if (filters.model?.trim()) params.set('model', filters.model.trim())
  if (filters.channel) params.set('channel', filters.channel)
  return params
}

export function fetchUsageSummary(filters: UsageFilters, signal: AbortSignal) {
  return request<UsageSummary>(`/api/admin/usage-records/summary?${usageParameters(filters)}`, { signal })
}

export function fetchUsageRecords(filters: UsageFilters, page: number, signal: AbortSignal, pageSize = 20) {
  const params = usageParameters(filters)
  params.set('page', String(page))
  params.set('pageSize', String(pageSize))
  if (filters.period === '24h' || filters.period === '30d') {
    params.set('period', filters.period)
    return request<UsagePage>(`/api/admin/usage-records?${params}`, { signal })
  }
  if (filters.from) params.set('from', new Date(`${filters.from}T00:00:00`).toISOString())
  if (filters.to) {
    const end = new Date(`${filters.to}T00:00:00`)
    end.setDate(end.getDate() + 1)
    params.set('to', end.toISOString())
  }
  return request<UsagePage>(`/api/admin/usage-records?${params}`, { signal })
}

export function fetchUsageDetail(id: string, signal: AbortSignal) {
  return request<UsageRecord>(`/api/admin/usage-records/${encodeURIComponent(id)}`, { signal })
}

export function reviewImageDelivery(id: string, action: 'retry' | 'refund') {
  return request<{ ok: boolean }>(`/api/admin/usage-records/${encodeURIComponent(id)}/image-delivery/${action}`, { method: 'POST' })
}

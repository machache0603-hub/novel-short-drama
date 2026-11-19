import { request } from './http'
import type { BillingSettlement, PriceDescription } from '../types/billing'
import { adminViewAPIPath, isAdminView } from '../utils/adminView'

export interface AgentCall { id: string; name: string; arguments: Record<string, unknown> }
// modelCall：产生这条助手消息的模型调用；inputTokens / outputTokens 为上游报告的用量（只作显示，计费以钱包为准；旧消息或未报告时为空）。
export interface AgentModelCall { model: string; source: string; round?: number; costMicros?: number; pending?: boolean; inputTokens?: number; outputTokens?: number }
export interface AgentMessage { id: string; role: string; content: string; calls?: AgentCall[]; callId?: string; status?: string; code?: number; modelCall?: AgentModelCall }
// canvasName 只用于列表显示；match 是搜索命中的正文片段；trimmed 是新建时自动清理的旧对话数。
export interface AgentThread { id: string; title: string; titleSet?: boolean; canvasId: string; canvasName?: string; model: string; messages: AgentMessage[]; costMicros: number; pending: boolean; settledMicros?: number; pendingMicros?: number; updatedAt?: string; match?: string; trimmed?: number }
export interface AgentModel { ref: string; name: string; source: string; capabilities: { tools: boolean; vision: boolean; maxContext: number }; priceDescription?: PriceDescription; inputPrice?: string; outputPrice?: string }
export interface AgentCatalog { available?: string; models: AgentModel[]; defaultModel: string; costLimitMicros: number; threadLimit?: number; skills: { id: string; title: string }[]; tools: { name: string; risk: string }[] }
export interface AgentEvent { type: string; runId?: string; text?: string; call?: AgentCall; thread?: AgentThread; risk?: string; code?: number }
export interface AgentSend { content: string; model: string; mode: string; page: string; canvasId: string; readOnly: boolean; context?: unknown; docs?: unknown }

/** 发送没有完成：rejected 表示服务器未受理、消息没有保存；interrupted 表示本轮已开始但中途中断。 */
export class AgentSendError extends Error {
  readonly kind: 'rejected' | 'interrupted'
  readonly code: number
  constructor(message: string, kind: 'rejected' | 'interrupted', code = 0) { super(message); this.name = 'AgentSendError'; this.kind = kind; this.code = code }
}

const base = '/api/agent'
export const agentCatalog = (page: string, mode: string, signal?:AbortSignal) => request<AgentCatalog>(`${base}/skills?page=${encodeURIComponent(page)}&mode=${mode}`,{signal})

// 参考图 AI 匹配：沿用助手的模型目录、单次预扣上限与计费；结果只供核对窗口预选，不写画布。
export interface ReferenceMatchRow { id: string; name: string; kind?: string; text?: string; candidates?: string[] }
export interface ReferenceMatchImage { id: string; assetId: string; title: string; fileName?: string; subject?: string; look?: string; keywords?: string[]; kind?: string }
export interface ReferenceMatchRequest { canvasId: string; model: string; vision: boolean; body: string; rows: ReferenceMatchRow[]; candidates: ReferenceMatchImage[] }
export interface ReferenceMatchResult { suggestions: { row: string; candidate: string; reason: string }[]; costMicros: number; pending: boolean; personal: boolean; imagesSent: number; invalid?: boolean }
export interface ReferenceMatchEstimate { known: boolean; maxMicros: number; personal: boolean; free: boolean; images: number; reserveMicros: number; overReserve: boolean }
export const matchReferencesWithAgent = (data: ReferenceMatchRequest, signal?: AbortSignal) => request<ReferenceMatchResult>(`${base}/reference-match`, { method: 'POST', body: JSON.stringify(data), signal })
export const estimateReferenceMatch = (data: ReferenceMatchRequest, signal?: AbortSignal) => request<ReferenceMatchEstimate>(`${base}/reference-match/estimate`, { method: 'POST', body: JSON.stringify(data), signal })
export const listAgentThreads = (query = '', signal?: AbortSignal) => request<AgentThread[]>(`${base}/threads${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`, { signal })
export const getAgentThread = (id: string) => request<AgentThread>(`${base}/threads/${id}`)
// 对话费用诊断（只读）：逐次调用在对话中记入的金额与钱包、使用记录的当前状态；不含提示词与正文。
export interface AgentCallBilling { billing?: BillingSettlement; chargeId?: string; chargeStatus: 'settled' | 'pending' | 'refunded' | 'not_billed' | 'none'; quoteMicros?: number; actualMicros?: number; refundedMicros?: number; recomputedMicros?: number; recordFound: boolean; recordStatus?: string; startedAt?: string; finishedAt?: string; inputTokens?: number; outputTokens?: number; cacheCreationTokens?: number; cacheReadTokens?: number; protocol?: string; pricingMode?: string; inputPrice?: string; outputPrice?: string }
export interface AgentThreadCall { messageId: string; turn: number; round: number; at: string; model: string; source: string; usageId?: string; recordedMicros: number; recordedPending: boolean; trimmed?: boolean; billing?: AgentCallBilling; issues?: string[] }
export interface AgentThreadBilling { threadId: string; recorded: { costMicros: number; settledMicros: number; pendingMicros: number; unsplitMicros: number; trimmedMicros?: number; unlinkedPendingMicros?: number }; wallet?: { balance: string; available: string; held: string }; calls: AgentThreadCall[]; untrackedCalls: number; trimmedCalls?: number; issues: string[] }
export const getAgentThreadBilling = (id: string) => request<AgentThreadBilling>(`${base}/threads/${id}/billing`)
export const createAgentThread = (canvasId: string) => request<AgentThread>(`${base}/threads`, { method: 'POST', body: JSON.stringify({ canvasId }) })
export const deleteAgentThread = (id: string) => request<void>(`${base}/threads/${id}`, { method: 'DELETE' })
export const renameAgentThread = (id: string, title: string) => request<void>(`${base}/threads/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) })
export const markAgentUndone = (id: string, callId: string) => request<void>(`${base}/threads/${id}/undone`, { method: 'POST', body: JSON.stringify({ callId }) })
export const stopAgent = (id: string) => request<void>(`${base}/threads/${id}/stop`, { method: 'POST', body: '{}' })
export const agentToolResult = (id: string, runId: string, callId: string, result: unknown) => request<void>(`${base}/threads/${id}/tool-results`, { method: 'POST', body: JSON.stringify({ runId, callId, result }) })

// 服务器在建立事件流之前拒绝（参数、登录、对话不存在等）时返回普通 JSON 错误，取出原因。
async function refusal(response: Response) {
  try {
    const body = await response.json() as { code?: unknown; message?: unknown }
    if (typeof body.message === 'string' && body.message) return new AgentSendError(body.message, 'rejected', Number(body.code) || 0)
  } catch { /* 不是 JSON 时使用通用说明 */ }
  return new AgentSendError('助手连接失败，请重新加载核对对话', 'rejected')
}

export async function streamAgent(id: string, data: AgentSend, signal: AbortSignal, receive: (event: AgentEvent) => void) {
  if (isAdminView() && data.mode !== 'ask') throw new Error('只读代看仅可问答')
  const response = await fetch(adminViewAPIPath(`${base}/threads/${id}/messages`), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal })
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw await refusal(response)
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = '', doneEvent = false, lastError = '', lastCode = 0, rejected: AgentSendError | null = null
  try {
    while (true) {
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done }).replace(/\r\n/g, '\n')
      if (buffer.length > 512 * 1024) throw new AgentSendError('助手响应过大，本轮已中断', 'interrupted')
      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2)
        const raw = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (!raw) continue
        const event = JSON.parse(raw) as AgentEvent
        if (event.type === 'done') doneEvent = true
        if (event.type === 'error') { lastError = event.text || lastError; lastCode = event.code ?? 0 }
        // 未受理：消息没有保存，由调用方撤回显示并恢复输入。
        if (event.type === 'rejected') { rejected = new AgentSendError(event.text || '本次发送未被受理', 'rejected', event.code ?? 0); continue }
        receive(event)
      }
      if (chunk.done) break
    }
    if (rejected) throw rejected
    // 收到错误但没收到结束时，保留收到的原因，不再用笼统的“连接已中断”覆盖。
    if (!doneEvent) throw new AgentSendError(lastError || '连接已中断，本轮不会自动重发，可点击继续', 'interrupted', lastCode)
  } finally { reader.releaseLock() }
}

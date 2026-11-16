import { request } from './http'
import { adminViewAPIPath, isAdminView } from '../utils/adminView'

export interface AgentCall { id: string; name: string; arguments: Record<string, unknown> }
export interface AgentMessage { id: string; role: string; content: string; calls?: AgentCall[]; callId?: string; status?: string }
export interface AgentThread { id: string; title: string; canvasId: string; model: string; messages: AgentMessage[]; costMicros: number; pending: boolean }
export interface AgentModel { ref: string; name: string; source: string; capabilities: { tools: boolean; vision: boolean; maxContext: number }; inputPrice?: string; outputPrice?: string }
export interface AgentCatalog { available?: string; models: AgentModel[]; defaultModel: string; costLimitMicros: number; skills: { id: string; title: string }[]; tools: { name: string; risk: string }[] }
export interface AgentEvent { type: string; runId?: string; text?: string; call?: AgentCall; thread?: AgentThread; risk?: string }
export interface AgentSend { content: string; model: string; mode: string; page: string; canvasId: string; readOnly: boolean; context?: unknown; docs?: unknown }
const base = '/api/agent'
export const agentCatalog = (page: string, mode: string, signal?:AbortSignal) => request<AgentCatalog>(`${base}/skills?page=${encodeURIComponent(page)}&mode=${mode}`,{signal})
export const listAgentThreads = () => request<AgentThread[]>(`${base}/threads`)
export const getAgentThread = (id: string) => request<AgentThread>(`${base}/threads/${id}`)
export const createAgentThread = (canvasId: string) => request<AgentThread>(`${base}/threads`, { method: 'POST', body: JSON.stringify({ canvasId }) })
export const deleteAgentThread = (id: string) => request<void>(`${base}/threads/${id}`, { method: 'DELETE' })
export const stopAgent = (id: string) => request<void>(`${base}/threads/${id}/stop`, { method: 'POST', body: '{}' })
export const agentToolResult = (id: string, runId: string, callId: string, result: unknown) => request<void>(`${base}/threads/${id}/tool-results`, { method: 'POST', body: JSON.stringify({ runId, callId, result }) })

export async function streamAgent(id: string, data: AgentSend, signal: AbortSignal, receive: (event: AgentEvent) => void) {
  if (isAdminView() && data.mode !== 'ask') throw new Error('只读代看仅可问答')
  const response = await fetch(adminViewAPIPath(`${base}/threads/${id}/messages`), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal })
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('助手连接失败，请重新加载核对对话')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = '', doneEvent = false
  try {
    while (true) {
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done }).replace(/\r\n/g, '\n')
      if (buffer.length > 512 * 1024) throw new Error('助手响应过大')
      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2)
        const raw = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (raw) { const event = JSON.parse(raw) as AgentEvent; if (event.type === 'done') doneEvent = true; receive(event) }
      }
      if (chunk.done) break
    }
    if (!doneEvent) throw new Error('连接已中断，本轮不会自动重发，可点击继续')
  } finally { reader.releaseLock() }
}

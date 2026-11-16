import { request } from './http'
export interface AgentSettings { revision: number; enabledSkills: string[]; models: string[]; defaultModel: string; costLimitMicros: number }
export interface AgentSettingsOptions { settings: AgentSettings; catalog: { skills: { id: string; title: string; modes: string[] }[]; models: { ref: string; name: string; source: string; capabilities: { tools: boolean }; inputPrice?: string; outputPrice?: string }[] } }
export const getAgentSettings = (signal?: AbortSignal) => request<AgentSettingsOptions>('/api/admin/agent/settings', { signal })
export const saveAgentSettings = (settings: AgentSettings, signal?: AbortSignal) => request<AgentSettings>('/api/admin/agent/settings', { method: 'PUT', body: JSON.stringify(settings), signal })

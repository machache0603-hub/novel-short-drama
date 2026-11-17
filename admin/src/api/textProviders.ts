import { request } from './http'

/** 模型系列、实际接口协议、网关预设、能力覆盖与思考参数；空值表示沿用上一级或原有默认。 */
export interface TextModelSettings {
  family?: string
  protocol?: string
  gateway?: string
  tools?: boolean
  vision?: boolean
  effort?: string
  thinking?: string
  thinkingBudget?: number
}
export interface TextExecutionSettings { maxOutputTokens?: number; outputTokenParameter?: string; supportsTools?: boolean }

/** 后端按配置解析出的实际协议与能力（含未配置时的旧规则），用于核对。 */
export interface TextModelEffective { family: string; protocol: string; tools: boolean; vision: boolean; error?: string }

export interface TextProvider {
  id: string
  name: string
  base: string
  models: string[]
  enabled: boolean
  keyMasked: string
  settings?: TextModelSettings
  modelSettings?: Record<string, TextModelSettings>
  effective?: Record<string, TextModelEffective>
  executionSettings?: TextExecutionSettings
  modelExecutionSettings?: Record<string, TextExecutionSettings>
}

export interface TextProviderForm {
  name: string
  base: string
  models: string[]
  key: string
  settings: TextModelSettings
  modelSettings: Record<string, TextModelSettings>
  executionSettings?: TextExecutionSettings
  modelExecutionSettings?: Record<string, TextExecutionSettings>
}

export function listTextProviders() {
  return request<{ list: TextProvider[]; models: string[] }>('/api/admin/text-providers')
}

export function saveTextProvider(id: string, form: TextProviderForm) {
  return request<TextProvider>(`/api/admin/text-providers${id ? `/${encodeURIComponent(id)}` : ''}`, {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(form),
  })
}

export function enableTextProvider(id: string, enabled: boolean) {
  return request<void>(`/api/admin/text-providers/${encodeURIComponent(id)}/enabled`, {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  })
}

export interface ProviderCatalogModel { id: string; name?: string }
export interface ProviderCatalog { models: ProviderCatalogModel[]; truncated: boolean; notice?: string }
export function discoverTextModels(value: { providerId?: string; base: string; key: string; protocol: string; gateway?: string }, signal?: AbortSignal) {
  return request<ProviderCatalog>('/api/admin/text-providers/models', { method: 'POST', body: JSON.stringify(value), signal })
}

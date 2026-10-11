import { request } from './http'

export interface TextProvider {
  id: string
  name: string
  base: string
  models: string[]
  enabled: boolean
  keyMasked: string
}

export interface TextProviderForm {
  name: string
  base: string
  models: string[]
  key: string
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

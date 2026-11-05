import { request } from './http'

export interface UserConcurrencySettings {
  userId: number
  limit: number
  revision: number
  defaultLimit: number
  effectiveLimit: number
}

export function fetchUserConcurrency(ids: number[], signal?: AbortSignal) {
  return request<UserConcurrencySettings[]>(`/api/admin/workflow-concurrency/users?ids=${ids.join(',')}`, { signal })
}

export function saveUserConcurrency(id: number, limit: number, revision: number) {
  return request<UserConcurrencySettings>(`/api/admin/workflow-concurrency/users/${id}`, {
    method: 'PUT', body: JSON.stringify({ limit, revision }),
  })
}

export interface WorkflowConcurrencySettings {
  perUser: number
  perProvider: number
  revision: number
}

export function fetchWorkflowConcurrency(signal?: AbortSignal) {
  return request<WorkflowConcurrencySettings>('/api/admin/workflow-concurrency', { signal })
}

export function saveWorkflowConcurrency(settings: WorkflowConcurrencySettings, signal?: AbortSignal) {
  return request<WorkflowConcurrencySettings>('/api/admin/workflow-concurrency', {
    method: 'PUT',
    body: JSON.stringify(settings),
    signal,
  })
}

import { request } from './http'

export interface CanvasVideoDevice {
  id: string
  name: string
  runtime: 'electron' | 'chrome'
  version: string
  lastSeen: string
  state?: 'active' | 'paused' | 'revoked'
  busy?: boolean
  pendingJobs?: CanvasVideoConnectionJob[]
  pendingJobCount?: number
}
export interface CanvasVideoConnectionJob { id: string; attempt: number; title: string; phase: string; submission: string }
export interface CanvasVideoConnectionStatus {
  deviceId: string
  state: 'active' | 'paused' | 'revoked'
  pendingJobs: CanvasVideoConnectionJob[]
  unsettledJobCount: number
  canForget: boolean
}
export interface CanvasVideoPairing { code: string; expiresAt: string }

export const listCanvasVideoDevices = () => request<CanvasVideoDevice[]>('/api/workflows/canvas-video/devices', { cache: 'no-store' })
export const createCanvasVideoPairing = () => request<CanvasVideoPairing>('/api/workflows/canvas-video/pairing', { method: 'POST' })
export const revokeCanvasVideoDevice = (id: string) => request<void>(`/api/workflows/canvas-video/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const disconnectCanvasVideoDevice = (id: string, stopTasks: boolean) => request<CanvasVideoConnectionStatus>(`/api/workflows/canvas-video/devices/${encodeURIComponent(id)}/disconnect`, { method: 'POST', body: JSON.stringify({ stopTasks }) })
export const resumeCanvasVideo = (jobId: string) => request<void>(`/api/workflows/canvas-video/jobs/${encodeURIComponent(jobId)}/resume`, { method: 'POST' })
export interface CanvasVideoRetryStatus { available: boolean; reason?: string; expiresAt?: string; runId?: string }
export function getCanvasVideoRetry(workflowId: string, jobId: string, signal?: AbortSignal) {
  return request<CanvasVideoRetryStatus>(`/api/workflows/${encodeURIComponent(workflowId)}/canvas-video/${encodeURIComponent(jobId)}/retry`, { signal, cache: 'no-store' })
}
export function retryCanvasVideo(workflowId: string, jobId: string, signal?: AbortSignal) {
  return request<{ runId: string }>(`/api/workflows/${encodeURIComponent(workflowId)}/canvas-video/${encodeURIComponent(jobId)}/retry`, { method: 'POST', signal })
}

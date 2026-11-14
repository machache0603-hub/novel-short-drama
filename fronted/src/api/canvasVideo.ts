import { request } from './http'

export interface CanvasVideoDevice {
  id: string
  name: string
  runtime: 'electron' | 'chrome'
  version: string
  lastSeen: string
}
export interface CanvasVideoPairing { code: string; expiresAt: string }

export const listCanvasVideoDevices = () => request<CanvasVideoDevice[]>('/api/workflows/canvas-video/devices')
export const createCanvasVideoPairing = () => request<CanvasVideoPairing>('/api/workflows/canvas-video/pairing', { method: 'POST' })
export const revokeCanvasVideoDevice = (id: string) => request<void>(`/api/workflows/canvas-video/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const resumeCanvasVideo = (jobId: string) => request<void>(`/api/workflows/canvas-video/jobs/${encodeURIComponent(jobId)}/resume`, { method: 'POST' })
export interface CanvasVideoRetryStatus { available: boolean; reason?: string; expiresAt?: string; runId?: string }
export function getCanvasVideoRetry(workflowId: string, jobId: string, signal?: AbortSignal) {
  return request<CanvasVideoRetryStatus>(`/api/workflows/${encodeURIComponent(workflowId)}/canvas-video/${encodeURIComponent(jobId)}/retry`, { signal, cache: 'no-store' })
}
export function retryCanvasVideo(workflowId: string, jobId: string, signal?: AbortSignal) {
  return request<{ runId: string }>(`/api/workflows/${encodeURIComponent(workflowId)}/canvas-video/${encodeURIComponent(jobId)}/retry`, { method: 'POST', signal })
}

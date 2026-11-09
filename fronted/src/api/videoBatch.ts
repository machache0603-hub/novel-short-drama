import { request } from './http'

export interface VideoBatchItem { nodeId: string; title: string; status: 'queued' | 'dispatching' | 'running' | 'done' | 'failed' | 'cancelled' | 'review'; runId?: string; message?: string }
export interface VideoBatch { id: string; status: 'running' | 'paused' | 'done' | 'cancelled'; version: number; createdAt: string; message?: string; items: VideoBatchItem[] }
const endpoint = (id: string) => `/api/workflows/${encodeURIComponent(id)}/video-batch`
export const getVideoBatch = (id: string, signal?:AbortSignal) => request<VideoBatch | null>(endpoint(id),{signal})
export const submitVideoBatch = (id: string, batchId: string, nodeIds: string[], regenerate: boolean, previousId: string) => request<VideoBatch>(endpoint(id), { method: 'POST', signal:AbortSignal.timeout(30000), body: JSON.stringify({ id: batchId, nodeIds, regenerate, previousId }) })
export const controlVideoBatch = (id: string, batchId: string, action: 'pause' | 'resume' | 'cancel') => request<VideoBatch>(endpoint(id) + '/control', { method: 'POST', signal:AbortSignal.timeout(30000), body: JSON.stringify({ id: batchId, action }) })

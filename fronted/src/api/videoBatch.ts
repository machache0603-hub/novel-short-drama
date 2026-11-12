import { request } from './http'

export interface VideoBatchItem { nodeId: string; title: string; status: 'queued' | 'dispatching' | 'preparing' | 'prepared' | 'verified' | 'submitting' | 'running' | 'done' | 'failed' | 'cancelled' | 'review' | 'attention'; runId?: string; message?: string; prepared?:boolean; verified?:boolean; submitted?:boolean; stopRequested?:boolean; retries?:number; progress?:{phase:string;progress:number;kind:string;label?:string} }
export interface VideoBatch { submitAll?: boolean; retryEach?: boolean; id: string; mode?:string; phase?:string; status: 'running' | 'paused' | 'done' | 'cancelled'; version: number; createdAt: string; message?: string; retryTarget?:number; items: VideoBatchItem[] }
const endpoint = (id: string) => `/api/workflows/${encodeURIComponent(id)}/video-batch`
export const getVideoBatch = (id: string, signal?:AbortSignal) => request<VideoBatch | null>(endpoint(id),{signal})
export const submitVideoBatch = (id: string, batchId: string, nodeIds: string[], regenerate: boolean, previousId: string, mode = '', retryTarget?: number) => request<VideoBatch>(endpoint(id), { method: 'POST', signal:AbortSignal.timeout(30000), body: JSON.stringify({ id: batchId, nodeIds, regenerate, previousId, mode, ...(mode==='doubao_prepare_all'?{submitAll:true}:{}), ...(mode==='doubao_prepare_all'&&retryTarget!==undefined?{retryTarget}:{}) }) })
export type VideoBatchAction = 'pause' | 'resume' | 'cancel' | 'stop-item'
export const controlVideoBatch = (id: string, batchId: string, action: VideoBatchAction, nodeId?:string) => request<VideoBatch>(endpoint(id) + '/control', { method: 'POST', signal:AbortSignal.timeout(30000), body: JSON.stringify({ id: batchId, action, nodeId }) })

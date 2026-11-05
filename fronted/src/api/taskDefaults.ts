import { request } from './http'
import type { ApiImageConfig } from './workflow'
import type { NodeRole, VideoParams } from '../pages/storyboard-flow/logic/types'

export interface TaskDefault {
  enabled: boolean
  title?: string
  prompt: string
  model?: string
  image?: Pick<ApiImageConfig, 'aspectRatio' | 'resolution' | 'quality'>
  video?: Omit<VideoParams, 'firstFrameAssetId' | 'lastFrameAssetId'>
  imagePresets?: ImageTaskPreset[]
}
export interface ImageTaskPreset {
  id: string
  name: string
  title?: string
  prompt: string
  model?: string
  image?: TaskDefault['image']
}
export interface TaskDefaults { revision: number; items: Partial<Record<NodeRole, TaskDefault>> }
export function getTaskDefaults(signal?: AbortSignal) { return request<TaskDefaults>('/api/workflows/task-defaults', { cache: 'no-store', signal }) }
export function saveTaskDefaults(value: TaskDefaults) {
  return request<TaskDefaults>('/api/workflows/task-defaults', { method: 'PUT', body: JSON.stringify(value) })
}

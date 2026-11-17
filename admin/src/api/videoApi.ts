import { request } from './http'
import type { PriceDescription } from '../types/billing'

export interface VideoApiModel {
  priceDescription?: PriceDescription
  id: string
  name: string
  routeRef: string
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface VideoApiRoute {
  priceDescription?: PriceDescription
  ref: string
  name: string
  model: string
  capabilities: unknown
}

export interface VideoApiModels {
  models: VideoApiModel[]
  routes: VideoApiRoute[]
}

export interface VideoApiKey {
  id: string
  name: string
  userId: number
  prefix: string
  createdAt: string
  revokedAt?: string
}

export type VideoApiModelInput = Pick<VideoApiModel, 'id' | 'name' | 'routeRef' | 'enabled'>
const base = '/api/admin/video-api'

export const listVideoApiModels = () => request<VideoApiModels>(`${base}/models`)
export const syncVideoApiModels = () => request<VideoApiModels>(`${base}/models/sync`, { method: 'POST' })
export function saveVideoApiModel(input: VideoApiModelInput, editing: boolean) {
  const { id, ...update } = input
  return request<VideoApiModel>(`${base}/models${editing ? `/${encodeURIComponent(id)}` : ''}`, {
    method: editing ? 'PUT' : 'POST',
    body: JSON.stringify(editing ? update : input),
  })
}
export const listVideoApiKeys = () => request<VideoApiKey[]>(`${base}/keys`)
export const createVideoApiKey = (name: string, userId: number) =>
  request<{ key: VideoApiKey; secret: string }>(`${base}/keys`, {
    method: 'POST', body: JSON.stringify({ name, userId }),
  })
export const revokeVideoApiKey = (id: string) =>
  request<VideoApiKey>(`${base}/keys/${encodeURIComponent(id)}`, { method: 'DELETE' })

import { request } from './http'
import type { PriceDescription } from '../types/billing'

export interface VideoApiKey {
  id: string
  name: string
  userId: number
  prefix: string
  createdAt: string
  revokedAt?: string
}

export interface PublicVideoModel {
  priceDescription?: PriceDescription
  id: string
  object: string
  name: string
  owned_by: string
  capabilities: unknown
}

export interface PublicVideoModels { object: 'list'; data: PublicVideoModel[] }

const base = '/api/video-api'
export const listVideoApiKeys = () => request<VideoApiKey[]>(`${base}/keys`)
export const createVideoApiKey = (name: string) =>
  request<{ key: VideoApiKey; secret: string }>(`${base}/keys`, { method: 'POST', body: JSON.stringify({ name }) })
export const revokeVideoApiKey = (id: string) =>
  request<VideoApiKey>(`${base}/keys/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const listPublicVideoModels = () => request<PublicVideoModels>(`${base}/models`)

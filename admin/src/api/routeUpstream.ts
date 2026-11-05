import { request } from './http'
import type { ModelPrice, UpstreamPriceReference } from './modelPricing'

export interface RouteUpstreamChannel {
  providerId: string
  providerName: string
  upstreamModel: string
  priority: number
  providerEnabled: boolean
  blocked: boolean
  available: boolean
  status: string
  sitePrice?: ModelPrice
  upstreamReference: UpstreamPriceReference
}

export interface RouteUpstream {
  kind: 'text' | 'image' | 'video'
  model: string
  groupName: string
  groupEnabled: boolean
  fetchedAt: string
  channels: RouteUpstreamChannel[]
}

export function getRouteUpstream(kind: RouteUpstream['kind'], model: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ kind, model })
  return request<RouteUpstream>(`/api/admin/model-routes/upstream?${query}`, { signal, cache: 'no-store' })
}

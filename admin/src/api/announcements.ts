// 【接口契约，后端未实现】站内公告（后台一侧）。用户端展示另行实现。
// 说明见 docs/admin-console-contracts.md。
import { request } from './http'

export type AnnouncementLevel = 'info' | 'warning' | 'critical'
export type AnnouncementPlacement = 'banner' | 'popup' | 'inbox'
export type AnnouncementStatus = 'draft' | 'scheduled' | 'active' | 'ended' | 'offline'
export type AnnouncementAudience = 'all' | 'users'

export interface Announcement {
  id: string
  title: string
  body: string
  level: AnnouncementLevel
  placements: AnnouncementPlacement[]
  audience: AnnouncementAudience
  userIds: number[]
  startsAt?: string
  endsAt?: string
  dismissible: boolean
  status: AnnouncementStatus
  revision: number
  createdAt: string
  updatedAt: string
  publishedAt?: string
  createdBy?: string
  stats?: { recipients?: number; reads?: number }
}

export interface AnnouncementInput {
  title: string
  body: string
  level: AnnouncementLevel
  placements: AnnouncementPlacement[]
  audience: AnnouncementAudience
  userIds: number[]
  startsAt: string
  endsAt: string
  dismissible: boolean
}

export interface AnnouncementPage {
  list: Announcement[]
  total: number
  page: number
  pageSize: number
}

const base = '/api/admin/announcements'

export function fetchAnnouncements(status: string, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), pageSize: '20' })
  if (status) params.set('status', status)
  return request<AnnouncementPage>(`${base}?${params}`, { signal, cache: 'no-store' })
}

export const createAnnouncement = (input: AnnouncementInput, requestId: string) =>
  request<Announcement>(base, { method: 'POST', body: JSON.stringify({ ...input, requestId }) })

export const updateAnnouncement = (id: string, input: AnnouncementInput, revision: number) =>
  request<Announcement>(`${base}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ ...input, revision }) })

export const publishAnnouncement = (id: string, revision: number) =>
  request<Announcement>(`${base}/${encodeURIComponent(id)}/publish`, { method: 'POST', body: JSON.stringify({ revision }) })

export const offlineAnnouncement = (id: string, revision: number) =>
  request<Announcement>(`${base}/${encodeURIComponent(id)}/offline`, { method: 'POST', body: JSON.stringify({ revision }) })

export const deleteAnnouncement = (id: string, revision: number) =>
  request<null>(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ revision }) })

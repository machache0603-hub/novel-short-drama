// admin 模块接口封装:统计、注册趋势、用户列表(分页 + 筛选)与用户治理。
import { request } from './http'

export function createUserView(userId: number) {
  return request<{ id: string; url: string }>(`/api/admin/users/${userId}/view-session`, { method: 'POST' })
}
export function revokeUserView(id: string) {
  return request(`/api/admin/view-sessions/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export interface RegistrationSettings {
  inviteEnabled: boolean
  hasInviteCode: boolean
}

export function fetchRegistrationSettings() {
  return request<RegistrationSettings>('/api/admin/registration-settings')
}

export function updateRegistrationSettings(inviteEnabled: boolean, inviteCode: string) {
  return request<RegistrationSettings>('/api/admin/registration-settings', {
    method: 'PUT',
    body: JSON.stringify({ inviteEnabled, inviteCode }),
  })
}

export interface AdminUser {
  inviteCode: string
  invitedBy?: number
  id: number
  phone?: string
  email?: string
  nickname: string
  role: 'user' | 'admin'
  status: 'active' | 'disabled'
  createdAt: string
  balance?: string
}

export interface UserPage {
  list: AdminUser[]
  total: number
  page: number
  pageSize: number
}

export interface DashboardStats {
  users: { total: number; active: number; disabled: number; admins: number }
}

export interface TrendPoint {
  date: string // YYYY-MM-DD
  email: number
  phone: number
}

export interface RegTrend {
  days: number
  list: TrendPoint[]
}

export interface UserListParams {
  query?: string
  role?: '' | 'user' | 'admin'
  status?: '' | 'active' | 'disabled'
  page?: number
  pageSize?: number
}

export function fetchDashboardStats() {
  return request<DashboardStats>('/api/admin/stats')
}

export function fetchRegTrend(days = 14) {
  return request<RegTrend>(`/api/admin/stats/trend?days=${days}`)
}

export function fetchAdminUsers(params: UserListParams = {}) {
  const qs = new URLSearchParams({
    page: String(params.page ?? 1),
    pageSize: String(params.pageSize ?? 20),
  })
  if (params.query) qs.set('q', params.query)
  if (params.role) qs.set('role', params.role)
  if (params.status) qs.set('status', params.status)
  return request<UserPage>(`/api/admin/users?${qs.toString()}`)
}

export function updateAdminUser(id: number, role: AdminUser['role'], status: AdminUser['status']) {
  return request<null>(`/api/admin/users/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ role, status }),
  })
}

export interface AdminWorkspaceFile {
  path: string
  name: string
  content: string
}

export interface AdminPrompt {
  id: number
  title: string
  category: string
  body: string
  extras: { title: string; note: string; body: string }[]
  useCount: number
  updatedAt: string
}

export interface AdminCharacter {
  id: number
  libraryScope: string
  name: string
  aliases: string[]
  description: string
  kind: string
  collection: string
  images: { assetId: string; note: string; isPrimary: boolean }[]
  relX?: number
  relY?: number
  updatedAt: string
}

export interface AdminAsset {
  id: string
  name: string
  path: string
  dir: string
  kind: string
  mime: string
  size: number
  tags: string[]
  updatedAt: string
}

export interface AdminWorkflowNode {
  id: string
  title: string
  role?: string
  io?: boolean
  input?: string
  instr?: string
  instructions?: string
  model?: string
  image?: unknown
  video?: unknown
  attachments?: { assetId: string; name: string; kind: string; mime?: string; size?: number }[]
  [key: string]: unknown
}

export interface AdminWorkflow {
  workflow: {
    id: string
    name: string
    nodes: AdminWorkflowNode[]
    edges: { from: string; to: string; kind?: string; fromPort?: string; toPort?: string }[]
    groups?: unknown[]
    updatedAt: string
  }
  memory: { key: string; value: string }[]
  lastRun?: unknown
}

export interface AdminUserContent {
  workspace: AdminWorkspaceFile[]
  workflows: AdminWorkflow[]
  prompts: AdminPrompt[]
  characters: AdminCharacter[]
  characterCategories: { name: string }[]
  relations: { id: number; aId: number; bId: number; labelAb: string; labelBa: string }[]
  canvasImages: { id: number; assetId: string; collection: string; x: number; y: number }[]
  assetTree: unknown[]
  assets: AdminAsset[]
}

export function fetchAdminUserContent(id: number) {
  return request<AdminUserContent>(`/api/admin/users/${id}/content`)
}

export function adminUserAssetRawURL(userID: number, assetID: string) {
  return `/api/admin/users/${userID}/assets/${encodeURIComponent(assetID)}/raw`
}

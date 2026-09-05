// admin 模块接口封装:统计、注册趋势、用户列表(分页 + 筛选)与用户治理。
import { request } from './http'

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
  id: number
  phone?: string
  email?: string
  nickname: string
  role: 'user' | 'admin'
  status: 'active' | 'disabled'
  createdAt: string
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

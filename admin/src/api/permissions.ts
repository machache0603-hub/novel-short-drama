// 【接口契约，后端未实现】管理员角色与动作级权限。说明见 docs/admin-console-contracts.md。
// 未接入时（纯文本 404/405 或 501）前端按全部权限处理，与当前所有管理员同权的行为一致。
import { request } from './http'

export interface MyPermissions {
  roleId: string
  roleName: string
  superAdmin: boolean
  permissions: string[]
}

export interface AdminRole {
  id: string
  name: string
  description: string
  builtin: boolean
  superAdmin: boolean
  permissions: string[]
  memberCount: number
  revision: number
  updatedAt: string
}

export interface RoleInput {
  name: string
  description: string
  permissions: string[]
}

export interface AdminMember {
  userId: number
  nickname: string
  account: string
  roleId: string
  roleName: string
  superAdmin: boolean
  lastActiveAt?: string
  revision: number
}

export const fetchMyPermissions = (signal?: AbortSignal) =>
  request<MyPermissions>('/api/admin/me/permissions', { signal, cache: 'no-store' })

export const listRoles = (signal?: AbortSignal) =>
  request<{ list: AdminRole[] }>('/api/admin/roles', { signal, cache: 'no-store' })

export const createRole = (input: RoleInput, requestId: string) =>
  request<AdminRole>('/api/admin/roles', { method: 'POST', body: JSON.stringify({ ...input, requestId }) })

export const updateRole = (id: string, input: RoleInput, revision: number) =>
  request<AdminRole>(`/api/admin/roles/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ ...input, revision }) })

export const deleteRole = (id: string, revision: number) =>
  request<null>(`/api/admin/roles/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ revision }) })

export const listAdmins = (signal?: AbortSignal) =>
  request<{ list: AdminMember[] }>('/api/admin/admins', { signal, cache: 'no-store' })

export const assignAdminRole = (userId: number, roleId: string, revision: number) =>
  request<AdminMember>(`/api/admin/admins/${userId}/role`, { method: 'PUT', body: JSON.stringify({ roleId, revision }) })

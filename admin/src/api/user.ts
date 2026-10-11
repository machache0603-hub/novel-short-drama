// 管理端用到的 user 模块接口(登录 / 会话 / 登出)。
import { request } from './http'

export interface ApiUser {
  id: number
  phone?: string
  email?: string
  nickname: string
  role: 'user' | 'admin'
  createdAt: string
}

export interface ApiAuthResp {
  user: ApiUser
}

export function loginUser(account: string, password: string, remember: boolean) {
  return request<ApiAuthResp>('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ mode: 'password', account, password, remember }),
  })
}

export function fetchMe() {
  return request<ApiUser>('/api/admin/me')
}

export function logoutUser() {
  return request<null>('/api/admin/logout', { method: 'POST' })
}

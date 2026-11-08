// user 模块接口封装,对应后端 /api/users/*。
import { request } from './http'

export interface ApiUser {
  inviteCode?: string
  id: number
  phone?: string // 已打码,如 138****1234
  email?: string
  nickname: string
  role: 'user' | 'admin'
  createdAt: string
}

export interface ApiAuthResp {
  user: ApiUser
}

export type CodeScene = 'register' | 'login' | 'reset'

export function fetchRegistrationOptions() {
  return request<{ inviteEnabled: boolean }>('/api/users/registration-options')
}

export function registerWithInvite(phone: string, password: string, inviteCode: string) {
  return request<ApiAuthResp>('/api/users/register/invite', {
    method: 'POST',
    body: JSON.stringify({ phone, password, inviteCode }),
  })
}

// 发送验证码;未接入短信/邮件服务商时后端返回 devCode 供联调
export function sendCode(target: string, scene: CodeScene, proof?: { captchaId: string; captchaAnswer: string }) {
  return request<{ devCode?: string; message?: string }>('/api/users/code', {
    method: 'POST',
    body: JSON.stringify({ target, scene, ...proof }),
  })
}

export function fetchCodeChallenge(target: string, scene: CodeScene) {
  return request<{ id: string; image: string }>('/api/users/code-challenge', {
    method: 'POST', body: JSON.stringify({ target, scene }),
  })
}

export function fetchLoginChallenge(target: string) {
  return request<{ id: string; image: string }>('/api/users/login-challenge', {
    method: 'POST', body: JSON.stringify({ target }),
  })
}

export function registerUser(account: string, code: string, password: string, inviteCode?: string) {
  return request<ApiAuthResp>('/api/users/register', {
    method: 'POST',
    body: JSON.stringify({ account, code, password, inviteCode }),
  })
}

export function loginUser(body: {
  captchaId?: string
  captchaAnswer?: string
  mode: 'password' | 'code'
  account: string
  password?: string
  code?: string
  remember: boolean
}) {
  return request<ApiAuthResp>('/api/users/login', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function resetPassword(account: string, code: string, password: string) {
  return request<null>('/api/users/password/reset', {
    method: 'POST',
    body: JSON.stringify({ account, code, password }),
  })
}

export function fetchMe() {
  return request<ApiUser>('/api/users/me')
}

export function logoutUser() {
  return request<null>('/api/users/logout', { method: 'POST' })
}

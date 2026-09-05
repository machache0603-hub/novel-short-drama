// 账号 / 验证码 / 密码校验,规则与后端 user 模块保持一致。
import type { AccountKind, PwdStrength } from './types'

export const rePhone = /^1[3-9]\d{9}$/
export const reEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
export const reCode = /^\d{6}$/

// accountKind 按格式判别账号类型,不合法返回 null。
export function accountKind(account: string): AccountKind | null {
  if (rePhone.test(account)) return 'phone'
  if (reEmail.test(account)) return 'email'
  return null
}

// validAccountOfKind 校验账号是否为指定类型(注册/找回时按用户选择的方式收窄)。
export function validAccountOfKind(account: string, kind: AccountKind): boolean {
  return kind === 'phone' ? rePhone.test(account) : reEmail.test(account)
}

// isValidPassword 8–32 位且同时包含字母和数字。
export function isValidPassword(pw: string): boolean {
  if (pw.length < 8 || pw.length > 32) return false
  return /[A-Za-z]/.test(pw) && /\d/.test(pw)
}

// pwdStrength 弱/中/强三档:长度 + 字符种类计分,仅提示不阻断。
export function pwdStrength(pw: string): PwdStrength {
  if (!pw) return { level: 0, text: '' }
  const kinds =
    Number(/[a-z]/.test(pw)) +
    Number(/[A-Z]/.test(pw)) +
    Number(/\d/.test(pw)) +
    Number(/[^A-Za-z0-9]/.test(pw))
  if (pw.length < 8) return { level: 1, text: '弱' }
  if (kinds >= 3 && pw.length >= 12) return { level: 3, text: '强' }
  if (kinds >= 2) return { level: 2, text: '中' }
  return { level: 1, text: '弱' }
}

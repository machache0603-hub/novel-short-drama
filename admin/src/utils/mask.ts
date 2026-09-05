// 列表账号脱敏:手机号后端已打码,邮箱在前端保留前 2 位 + 域名;
// 管理员自己的账号完整显示(由调用方决定是否脱敏)。
export function maskEmail(email: string): string {
  const at = email.indexOf('@')
  if (at <= 0) return email
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`
}

export function maskAccount(u: { email?: string; phone?: string }, full = false): string {
  if (u.email) return full ? u.email : maskEmail(u.email)
  return u.phone || '—'
}

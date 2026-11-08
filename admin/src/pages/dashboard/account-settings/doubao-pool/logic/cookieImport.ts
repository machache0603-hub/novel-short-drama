import type { CookieImport, HostedSession } from '../../../../../api/browserHost'

export type CookieDraft = { name: string; cookies: unknown }
export function parseCookieDrafts(text: string, name: string, batch: boolean): CookieDraft[] {
  const raw = text.trim()
  if (!raw) throw new Error('请粘贴 Cookie，或选择导出文件')
  let value: unknown = raw
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try { value = JSON.parse(raw) } catch { throw new Error('JSON 格式有误，请使用完整的 Cookie 导出内容') }
  }
  let accounts: CookieDraft[]
  if (batch) {
    const list = !Array.isArray(value) && typeof value === 'object' && value !== null && 'accounts' in value ? value.accounts : value
    if (!Array.isArray(list) || !list.every(v => v && typeof v === 'object' && typeof v.name === 'string' && 'cookies' in v)) throw new Error('批量粘贴格式为 [{"name":"账号名称","cookies":完整Cookie数组或文本}]，也可多选导出文件')
    accounts = list.map(v => ({ name: v.name.trim(), cookies: v.cookies as unknown }))
  } else accounts = [{ name: name.trim(), cookies: value }]
  validateDrafts(accounts)
  return accounts
}
export function validateDrafts(accounts: CookieDraft[]) {
  if (!accounts.length || accounts.length > 20) throw new Error('每次导入 1～20 个账号')
  for (const account of accounts) {
    if (!account.name || [...account.name].length > 40) throw new Error('每个账号名称需填写 1～40 个字')
    if (new Blob([JSON.stringify(account.cookies)]).size > 256 * 1024) throw new Error('单个账号 Cookie 不能超过 256 KiB')
  }
  if (new Blob([JSON.stringify(accounts)]).size > 1900 * 1024) throw new Error('本批次内容过大，请拆分为多批导入')
}
export function cookieRequests(drafts: CookieDraft[], edit?: { id: string; revision: number }): CookieImport[] {
  return drafts.map(d => ({ ...d, id: edit?.id, revision: edit?.revision ?? 0, requestId: crypto.randomUUID() }))
}
const labels: Record<string, string> = { valid: '登录可用', expired: '登录已失效', verification: '需要网页验证', unchecked: '待检查', checking: '检查中', network_error: '网络异常，稍后重查', unknown: '暂未识别登录状态' }
export function sessionLabel(session?: HostedSession) {
  const label = labels[session?.status ?? 'unchecked'] ?? '待检查'
  return session?.checkRequested ? `${label} · 已排队检查` : label
}
export function checkedLabel(session?: HostedSession) { return session?.checkedAt ? new Date(session.checkedAt).toLocaleString('zh-CN', { hour12: false }) : '尚未检查' }

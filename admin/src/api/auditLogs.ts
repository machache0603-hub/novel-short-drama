// 【接口契约，后端未实现】管理员操作审计。说明见 docs/admin-console-contracts.md。
import { request } from './http'

export type AuditResult = 'success' | 'failure'

export interface AuditLog {
  id: string
  createdAt: string
  adminId: number
  adminName: string
  category: string
  action: string
  actionLabel: string
  targetType: string
  targetId: string
  targetLabel: string
  summary: string
  result: AuditResult
  ip: string
  requestId?: string
  // 变更前后快照：后端需去除密钥、Cookie、完整兑换码等敏感字段后再返回。
  before?: unknown
  after?: unknown
}

export interface AuditFilters {
  query: string
  adminId: string
  category: string
  result: string
  from: string
  to: string
}

export interface AuditPage {
  list: AuditLog[]
  total: number
  page: number
  pageSize: number
}

export const auditCategories = [
  { value: '', label: '全部类型' },
  { value: 'user', label: '用户' },
  { value: 'wallet', label: '余额与兑换码' },
  { value: 'usage', label: '使用记录' },
  { value: 'provider', label: '服务商与价格' },
  { value: 'route', label: '模型分组' },
  { value: 'openapi', label: '开放 API' },
  { value: 'doubao', label: '豆包账号池' },
  { value: 'settings', label: '系统设置' },
  { value: 'announcement', label: '站内公告' },
  { value: 'role', label: '角色与权限' },
  { value: 'session', label: '登录与会话' },
]

function auditParams(filters: AuditFilters) {
  const params = new URLSearchParams()
  if (filters.query.trim()) params.set('q', filters.query.trim())
  if (filters.adminId) params.set('adminId', filters.adminId)
  if (filters.category) params.set('category', filters.category)
  if (filters.result) params.set('result', filters.result)
  if (filters.from) params.set('from', new Date(`${filters.from}T00:00:00`).toISOString())
  if (filters.to) {
    const end = new Date(`${filters.to}T00:00:00`)
    end.setDate(end.getDate() + 1)
    params.set('to', end.toISOString())
  }
  return params
}

export function fetchAuditLogs(filters: AuditFilters, page: number, signal?: AbortSignal) {
  const params = auditParams(filters)
  params.set('page', String(page))
  params.set('pageSize', '20')
  return request<AuditPage>(`/api/admin/audit-logs?${params}`, { signal, cache: 'no-store' })
}

export function fetchAuditLog(id: string, signal?: AbortSignal) {
  return request<AuditLog>(`/api/admin/audit-logs/${encodeURIComponent(id)}`, { signal, cache: 'no-store' })
}

// CSV 由后端按同样的筛选条件生成，浏览器以同源 Cookie 直接下载。
export function auditExportURL(filters: AuditFilters) {
  return `/api/admin/audit-logs/export?${auditParams(filters)}`
}

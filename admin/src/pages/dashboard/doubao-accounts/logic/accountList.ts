import type { PoolAccount } from '../../../../api/browserPool'
import { accountEnableIssue } from './poolConfiguration'

export const statusOptions = [
  { value: 'removing', label: '正在删除' }, { value: '', label: '全部' }, { value: 'valid', label: '登录可用' },
  { value: 'expired', label: '登录已失效' }, { value: 'verification', label: '需要网页验证' },
  { value: 'unchecked', label: '待检查' }, { value: 'checking', label: '检查中' },
  { value: 'queued', label: '已排队检查' }, { value: 'network_error', label: '网络异常' },
  { value: 'unknown', label: '暂未识别' },
]
export const pageSizes = [10, 20, 50]
export type AccountFilters = { search: string; status: string; enabled: string; source: string }
export const emptyFilters: AccountFilters = { search: '', status: '', enabled: '', source: '' }

export function accountStatus(account: PoolAccount) {
  const status = account.removalPending ? 'removing' : account.hostSession?.status || 'unchecked'
  return statusOptions.some(option => option.value === status) ? status : 'unknown'
}

export function filterAccounts(accounts: PoolAccount[], filters: AccountFilters) {
  const terms = filters.search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return accounts.filter(account => {
    if (!account.hosted) return false
    if (terms.some(term => !`${account.name} ${account.id}`.toLocaleLowerCase().includes(term))) return false
    if (filters.status === 'queued' ? !account.hostSession?.checkRequested : filters.status && accountStatus(account) !== filters.status) return false
    if (filters.enabled && account.enabled !== (filters.enabled === 'enabled')) return false
    if (filters.source && (account.hostSession?.source === 'cookie' ? 'cookie' : 'browser') !== filters.source) return false
    return true
  }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id))
}

export function paginateAccounts<T>(accounts: T[], requestedPage: number, requestedSize: number) {
  const pageSize = pageSizes.includes(requestedSize) ? requestedSize : pageSizes[0]
  const total = accounts.length
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(pageCount, Math.max(1, Math.trunc(requestedPage) || 1))
  const start = total ? (page - 1) * pageSize + 1 : 0
  const end = Math.min(page * pageSize, total)
  // 始终保留首末页和当前页附近的页码，账号数量增长时不生成无限多按钮。
  const candidates = [1, pageCount, page - 1, page, page + 1]
  const pages = [...new Set(candidates.filter(n => n >= 1 && n <= pageCount))].sort((a, b) => a - b)
    .flatMap((n, index, list) => index && n - list[index - 1] > 1 ? ['gap-' + n, n] : [n])
  return { items: accounts.slice(start ? start - 1 : 0, end), page, pageCount, pageSize, total, start, end, pages }
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
export function accountTime(value?: number) {
  return value && Number.isFinite(value) && !Number.isNaN(new Date(value).getTime()) ? dateFormat.format(value).replaceAll('/', '-') : '—'
}

export function accountRow(account: PoolAccount) {
  const status = accountStatus(account)
  return {
    ...account, statusKey: status,
    enableIssue: accountEnableIssue(account),
    blockedLabel: account.blockedReason === 'quota_exhausted' ? (account.quotaStatus === 'exhausted' ? '豆包已提示今日额度用完，次日允许重新尝试' : '额度待重新核验') : ({ login: '需要登录', verification: '需要完成网页验证', model_access: '账号缺少型号权限' } as Record<string, string>)[account.blockedReason ?? ''] ?? '',
    modelLabel: account.models.map(model => model === 'seedance-2.0-fast' ? '2.0 Fast' : '2.0').join(' / '),
    quotaLabel: account.quotaStatus === 'exhausted' ? '今日额度用完' : account.quotaStatus === 'recheck' ? '待重新核验' : '待豆包确认',
    quotaDetail: `今日已提交 ${account.submitted} · 准备中 ${account.reserved}`,
    successLabel: account.statistics ? `${account.statistics.succeeded30Days} 个` : '—',
    todaySuccessLabel: account.statistics ? `今日成功 ${account.statistics.succeededToday} 个` : '统计暂不可用',
    lastSuccessLabel: account.statistics?.lastSucceededAt ? `最近成功：${accountTime(Date.parse(account.statistics.lastSucceededAt))}` : account.statistics ? '近 30 天暂无成功视频' : '统计暂不可用',
    statusLabel: statusOptions.find(option => option.value === status)?.label ?? '暂未识别',
    sourceLabel: account.hostSession?.source === 'cookie' ? 'Cookie 导入' : '远程登录',
    shortID: account.id.length > 12 ? `${account.id.slice(0, 6)}…${account.id.slice(-4)}` : account.id,
    checkedLabel: account.hostSession?.checkedAt ? accountTime(account.hostSession.checkedAt) : '尚未检查',
    expiresLabel: accountTime(account.hostSession?.expiresAt),
  }
}
export type AccountRow = ReturnType<typeof accountRow>

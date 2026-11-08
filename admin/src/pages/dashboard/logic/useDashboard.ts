// 管理工作站主 hook:概览数据(统计/趋势/最近注册)与用户治理(搜索/筛选/分页/确认流)。
import { useEffect, useRef, useState } from 'react'
import type { ApiUser } from '../../../api/user'
import { useAdminRoute } from '../../../hooks/useAdminRoute'
import {
  fetchAdminUsers,
  fetchDashboardStats,
  fetchRegTrend,
  updateAdminUser,
} from '../../../api/admin'
import type { AdminUser, DashboardStats, TrendPoint, UserListParams } from '../../../api/admin'
import type { ConfirmState, UserChip } from './types'

export const PAGE_SIZE = 20
const RECENT_SIZE = 5
const TREND_DAYS = 14
const TOAST_MS = 2400

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败'
}

function chipParams(chip: UserChip): Pick<UserListParams, 'role' | 'status'> {
  if (chip === 'admin') return { role: 'admin' }
  if (chip === 'disabled') return { status: 'disabled' }
  return {}
}

export type DashboardController = ReturnType<typeof useDashboard>

export function useDashboard(currentUser: ApiUser) {
  const { tab, accountTab, navigate: setTab, navigateAccount } = useAdminRoute()
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [trend, setTrend] = useState<TrendPoint[]>([])
  const [recent, setRecent] = useState<AdminUser[]>([])
  const [users, setUsers] = useState<AdminUser[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  const [chip, setChip] = useState<UserChip>('all')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const toastTimer = useRef(0)

  function showToast(message: string) {
    window.clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = window.setTimeout(() => setToast(''), TOAST_MS)
  }

  async function loadOverview() {
    const [nextStats, nextTrend, nextRecent] = await Promise.all([
      fetchDashboardStats(),
      fetchRegTrend(TREND_DAYS),
      fetchAdminUsers({ page: 1, pageSize: RECENT_SIZE }),
    ])
    setStats(nextStats)
    setTrend(nextTrend.list)
    setRecent(nextRecent.list)
  }

  async function loadUsers(next: { page?: number; query?: string; chip?: UserChip } = {}) {
    const target = {
      page: next.page ?? page,
      query: (next.query ?? query).trim(),
      chip: next.chip ?? chip,
    }
    const data = await fetchAdminUsers({
      ...chipParams(target.chip),
      query: target.query,
      page: target.page,
      pageSize: PAGE_SIZE,
    })
    setUsers(data.list)
    setTotal(data.total)
    setPage(data.page)
  }

  useEffect(() => {
    let alive = true
    Promise.all([
      fetchDashboardStats(),
      fetchRegTrend(TREND_DAYS),
      fetchAdminUsers({ page: 1, pageSize: RECENT_SIZE }),
      fetchAdminUsers({ page: 1, pageSize: PAGE_SIZE }),
    ])
      .then(([nextStats, nextTrend, nextRecent, firstPage]) => {
        if (!alive) return
        setStats(nextStats)
        setTrend(nextTrend.list)
        setRecent(nextRecent.list)
        setUsers(firstPage.list)
        setTotal(firstPage.total)
        setPage(firstPage.page)
      })
      .catch((error: unknown) => {
        if (alive) setToast(messageOf(error))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  async function refresh() {
    setRefreshing(true)
    try {
      await loadOverview()
      showToast('数据已刷新')
    } catch (error) {
      showToast(messageOf(error))
    } finally {
      setRefreshing(false)
    }
  }

  async function reloadUsers(next: { page?: number; query?: string; chip?: UserChip } = {}) {
    setBusy(true)
    try {
      await loadUsers(next)
    } catch (error) {
      showToast(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  function askChange(item: AdminUser, action: 'role' | 'status') {
    if (item.id === currentUser.id) {
      showToast('为防止失去管理权限,不能修改当前账号')
      return
    }
    if (action === 'role') {
      const promote = item.role === 'user'
      setConfirm({
        user: item,
        role: promote ? 'admin' : 'user',
        status: item.status,
        title: promote ? '授予管理权限' : '撤销管理权限',
        body: promote
          ? `授予后「${item.nickname}」可登录管理工作站并管理平台数据。`
          : `撤销后「${item.nickname}」将失去管理后台访问权限,可随时重新授予。`,
        confirmText: promote ? '设为管理' : '撤销管理',
        danger: !promote,
      })
      return
    }
    const disable = item.status === 'active'
    setConfirm({
      user: item,
      role: item.role,
      status: disable ? 'disabled' : 'active',
      title: disable ? '停用账号' : '启用账号',
      body: disable
        ? `停用后「${item.nickname}」将无法登录,已有会话立即失效。此操作可随时撤销。`
        : `启用后「${item.nickname}」可重新登录平台。`,
      confirmText: disable ? '停用账号' : '启用账号',
      danger: disable,
    })
  }

  async function confirmChange() {
    if (!confirm) return
    setBusy(true)
    try {
      await updateAdminUser(confirm.user.id, confirm.role, confirm.status)
      await Promise.all([loadUsers(), loadOverview()])
      const disabled = confirm.status === 'disabled' && confirm.user.status === 'active'
      setConfirm(null)
      showToast(disabled ? `已停用「${confirm.user.nickname}」,该账号会话已失效` : '用户已更新')
    } catch (error) {
      showToast(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const newInTrend = trend.reduce((sum, p) => sum + p.email + p.phone, 0)
  const activeRate =
    stats && stats.users.total > 0
      ? `${((stats.users.active / stats.users.total) * 100).toFixed(1)}%`
      : '—'
  const insight =
    !stats || stats.users.disabled === 0
      ? '一切平稳:近期没有被停用的账号,保持关注新注册用户即可。'
      : `当前有 ${stats.users.disabled} 个停用账号,建议复核近期注册中的异常行为。`
  const emptyText = query.trim() ? `未找到匹配「${query.trim()}」的账号` : '没有符合条件的账号'

  return {
    tab,
    accountTab,
    navigateAccount,
    setTab,
    stats,
    trend,
    recent,
    users,
    total,
    totalPages,
    page,
    query,
    setQuery,
    chip,
    loading,
    refreshing,
    busy,
    toast,
    confirm,
    newInTrend,
    activeRate,
    insight,
    emptyText,
    refresh: () => void refresh(),
    searchUsers: () => void reloadUsers({ page: 1 }),
    selectChip: (next: UserChip) => {
      setChip(next)
      void reloadUsers({ page: 1, chip: next })
    },
    gotoPage: (p: number) => {
      if (p >= 1 && p <= totalPages && p !== page) void reloadUsers({ page: p })
    },
    clearSearch: () => {
      setQuery('')
      setChip('all')
      void reloadUsers({ page: 1, query: '', chip: 'all' })
    },
    askChange,
    confirmChange: () => void confirmChange(),
    cancelConfirm: () => setConfirm(null),
  }
}

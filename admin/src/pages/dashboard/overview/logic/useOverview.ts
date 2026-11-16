// 数据概览主 hook：用户统计、注册趋势、最近注册；运营状态卡片使用外壳的共享快照。
import { useEffect, useRef, useState } from 'react'
import { fetchAdminUsers, fetchDashboardStats, fetchRegTrend } from '../../../../api/admin'
import type { AdminUser, DashboardStats, TrendPoint } from '../../../../api/admin'
import { errorMessage } from '../../../../api/http'
import { usePermissions } from '../../../../hooks/usePermissions'
import type { useOpsSnapshot } from '../../logic/useOpsSnapshot'
import { opsCards } from './opsCards'

const RECENT_SIZE = 5
const TREND_DAYS = 14
const TOAST_MS = 2400

type Ops = ReturnType<typeof useOpsSnapshot>

function fetchOverview() {
  return Promise.all([
    fetchDashboardStats(),
    fetchRegTrend(TREND_DAYS),
    fetchAdminUsers({ page: 1, pageSize: RECENT_SIZE }),
  ])
}

export function useOverview(ops: Ops) {
  const { can } = usePermissions()
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [trend, setTrend] = useState<TrendPoint[]>([])
  const [recent, setRecent] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const toastTimer = useRef(0)
  const alive = useRef(true)

  async function load() {
    const [nextStats, nextTrend, nextRecent] = await fetchOverview()
    if (!alive.current) return
    setStats(nextStats)
    setTrend(nextTrend.list)
    setRecent(nextRecent.list)
    setError('')
  }

  // 首次进入页面读取一次；之后由刷新按钮触发。
  useEffect(() => {
    alive.current = true
    fetchOverview()
      .then(([nextStats, nextTrend, nextRecent]) => {
        if (!alive.current) return
        setStats(nextStats)
        setTrend(nextTrend.list)
        setRecent(nextRecent.list)
      })
      .catch(reason => { if (alive.current) setError(errorMessage(reason, '概览数据读取失败')) })
      .finally(() => { if (alive.current) setLoading(false) })
    const timer = toastTimer
    return () => { alive.current = false; window.clearTimeout(timer.current) }
  }, [])

  function showToast(message: string) {
    window.clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = window.setTimeout(() => setToast(''), TOAST_MS)
  }

  async function refresh() {
    setRefreshing(true)
    ops.refresh()
    try {
      await load()
      showToast('数据已刷新')
    } catch (reason) {
      if (alive.current) setError(errorMessage(reason, '概览数据读取失败'))
    } finally {
      if (alive.current) { setRefreshing(false); setLoading(false) }
    }
  }

  const newInTrend = trend.reduce((sum, point) => sum + point.email + point.phone, 0)
  const activeRate = stats && stats.users.total > 0 ? `${((stats.users.active / stats.users.total) * 100).toFixed(1)}%` : '—'
  const insight = !stats || stats.users.disabled === 0
    ? '一切平稳：近期没有被停用的账号，保持关注新注册用户即可。'
    : `当前有 ${stats.users.disabled} 个停用账号，建议复核近期注册中的异常行为。`

  return {
    stats, trend, recent, loading, refreshing, error, toast, newInTrend, activeRate, insight,
    show: { usage: can('usage.view'), pool: can('doubao.view'), server: can('monitor.view'), routes: can('routes.view'), users: can('users.view') },
    ops: opsCards(ops.snapshot),
    opsLoading: ops.loading && !ops.snapshot.updatedAt,
    refresh: () => void refresh(),
  }
}

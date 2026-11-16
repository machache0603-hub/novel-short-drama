// 外壳级运营快照：每分钟（标签页可见时）读取一次账号池、模型分组、系统监控与今日请求数，
// 供告警铃铛与数据概览共用，避免各自轮询。只调用现有只读接口，按权限跳过无权查看的来源。
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchBrowserPool } from '../../../api/browserPool'
import { listRoutes } from '../../../api/modelRoutes'
import { fetchSystemMonitor } from '../../../api/systemMonitor'
import { fetchUsageRecords, type UsageFilters } from '../../../api/usageRecords'
import { errorMessage } from '../../../api/http'
import { emptySnapshot, localDate, type OpsSnapshot, type OpsSource } from './opsAlerts'

const INTERVAL_MS = 60000
const TIMEOUT_MS = 20000

export interface OpsAccess { pool: boolean; routes: boolean; monitor: boolean; usage: boolean }

function dayFilters(date: string, status = ''): UsageFilters {
  return { query: '', userId: '', kind: '', status, from: date, to: date }
}

export function useOpsSnapshot(access: OpsAccess) {
  const [snapshot, setSnapshot] = useState<OpsSnapshot>(emptySnapshot)
  const [loading, setLoading] = useState(true)
  const pending = useRef<AbortController | null>(null)
  const loadedAt = useRef(0)
  const { pool, routes, monitor, usage } = access

  const load = useCallback(async () => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const timer = window.setTimeout(() => controller.abort('timeout'), TIMEOUT_MS)
    setLoading(true)
    const date = localDate()
    const skip = Promise.resolve(null)
    const [poolResult, routesResult, monitorResult, totalResult, failedResult] = await Promise.allSettled([
      pool ? fetchBrowserPool(controller.signal) : skip,
      routes ? listRoutes() : skip,
      monitor ? fetchSystemMonitor(controller.signal) : skip,
      usage ? fetchUsageRecords(dayFilters(date), 1, controller.signal, 1) : skip,
      usage ? fetchUsageRecords(dayFilters(date, 'failed'), 1, controller.signal, 1) : skip,
    ])
    window.clearTimeout(timer)
    if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
    const errors: Partial<Record<OpsSource, string>> = {}
    const timeout = controller.signal.reason === 'timeout' ? '读取超时' : ''
    if (poolResult.status === 'rejected') errors.pool = timeout || errorMessage(poolResult.reason, '读取失败')
    if (routesResult.status === 'rejected') errors.routes = errorMessage(routesResult.reason, '读取失败')
    if (monitorResult.status === 'rejected') errors.monitor = timeout || errorMessage(monitorResult.reason, '读取失败')
    if (totalResult.status === 'rejected' || failedResult.status === 'rejected') errors.usage = timeout || '今日请求统计读取失败'
    setSnapshot(previous => ({
      pool: poolResult.status === 'fulfilled' ? poolResult.value : previous.pool,
      routes: routesResult.status === 'fulfilled' ? routesResult.value : previous.routes,
      monitor: monitorResult.status === 'fulfilled' ? monitorResult.value : previous.monitor,
      usage: totalResult.status === 'fulfilled' && failedResult.status === 'fulfilled' && totalResult.value && failedResult.value
        ? { date, total: totalResult.value.total, failed: failedResult.value.total }
        : previous.usage,
      errors,
      updatedAt: Date.now(),
    }))
    loadedAt.current = Date.now()
    if (pending.current === controller) pending.current = null
    setLoading(false)
  }, [pool, routes, monitor, usage])

  useEffect(() => {
    let alive = true
    void Promise.resolve().then(() => { if (alive) void load() })
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, INTERVAL_MS)
    const visible = () => { if (!document.hidden && Date.now() - loadedAt.current > INTERVAL_MS) void load() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      alive = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
      pending.current?.abort()
    }
  }, [load])

  return { snapshot, loading, refresh: () => void load() }
}

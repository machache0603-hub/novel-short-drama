// 运营快照与告警推导：只使用现有接口数据，不新增后端调用。纯函数，便于单测。
import type { BrowserPool } from '../../../api/browserPool'
import type { RouteData } from '../../../api/modelRoutes'
import type { SystemSnapshot } from '../../../api/systemMonitor'

export type OpsSource = 'pool' | 'routes' | 'monitor' | 'usage'

export interface UsageToday { date: string; total: number; failed: number }

export interface OpsSnapshot {
  pool: BrowserPool | null
  routes: RouteData | null
  monitor: SystemSnapshot | null
  usage: UsageToday | null
  errors: Partial<Record<OpsSource, string>>
  updatedAt: number
}

export const emptySnapshot: OpsSnapshot = { pool: null, routes: null, monitor: null, usage: null, errors: {}, updatedAt: 0 }

export type AlertTone = 'danger' | 'warning' | 'info'

export interface OpsAlert {
  id: string
  tone: AlertTone
  title: string
  detail: string
  href: string
}

const sourceLabels: Record<OpsSource, { label: string; href: string }> = {
  pool: { label: '豆包账号池', href: '#/doubao-accounts' },
  routes: { label: '模型分组', href: '#/model-routes' },
  monitor: { label: '系统监控', href: '#/system-monitor' },
  usage: { label: '今日使用记录', href: '#/usage-records' },
}

const pad = (n: number) => String(n).padStart(2, '0')
export function localDate(time = new Date()) {
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`
}

export function failedTodayHref(date: string) {
  return `#/usage-records?status=failed&from=${date}&to=${date}`
}

export function poolSummary(pool: BrowserPool | null) {
  const accounts = (pool?.accounts ?? []).filter(account => account.hosted && !account.removalPending)
  const status = (value: string) => accounts.filter(account => account.hostSession?.status === value)
  const usable = accounts.filter(account => account.enabled && account.hostSession?.status === 'valid' && !account.blockedReason)
  const needsAction = accounts.filter(account => account.enabled && (account.hostSession?.status === 'expired' || account.hostSession?.status === 'verification'))
  return {
    open: pool?.enabled ?? false,
    total: accounts.length,
    valid: status('valid').length,
    enabled: accounts.filter(account => account.enabled).length,
    usable: usable.length,
    expired: status('expired').length,
    verification: status('verification').length,
    needsAction: needsAction.length,
    queued: pool?.queued ?? 0,
    active: pool?.active ?? 0,
  }
}

export function routeHealth(routes: RouteData | null) {
  return (routes?.groups ?? []).map(group => {
    const blocked = group.members.filter(member => member.blocked).length
    return { id: group.id, name: group.name, kind: group.kind, enabled: group.enabled, members: group.members.length, blocked }
  })
}

export function deriveAlerts(snapshot: OpsSnapshot): OpsAlert[] {
  const alerts: OpsAlert[] = []
  if (snapshot.pool) {
    const pool = poolSummary(snapshot.pool)
    if (pool.needsAction > 0) alerts.push({
      id: 'pool-session', tone: 'danger', href: '#/doubao-accounts',
      title: `${pool.needsAction} 个已启用的豆包账号需要处理`,
      detail: `登录已失效 ${pool.expired} 个 · 需要网页验证 ${pool.verification} 个`,
    })
    if (pool.open && pool.usable === 0) alerts.push({
      id: 'pool-empty', tone: 'danger', href: '#/doubao-accounts',
      title: '网站号池已开放，但没有可用账号', detail: '新提交会排队等待，请启用登录可用的账号。',
    })
  }
  for (const group of routeHealth(snapshot.routes)) {
    if (!group.enabled || group.blocked === 0) continue
    const all = group.blocked === group.members
    alerts.push({
      id: `route-${group.id}`, tone: all ? 'danger' : 'warning', href: '#/model-routes',
      title: all ? `分组「${group.name}」的服务商全部故障停用` : `分组「${group.name}」有 ${group.blocked} 个服务商故障停用`,
      detail: all ? '该分组暂时无法处理新请求，需人工恢复。' : `共 ${group.members} 个服务商，其余继续参与路由。`,
    })
  }
  if (snapshot.monitor) {
    for (const disk of snapshot.monitor.disks) {
      if (disk.usedPercent < 80) continue
      alerts.push({
        id: `disk-${disk.mount}`, tone: disk.usedPercent >= 90 ? 'danger' : 'warning', href: '#/system-monitor',
        title: `磁盘 ${disk.mount} 已使用 ${disk.usedPercent.toFixed(1)}%`, detail: '剩余空间不足会影响素材上传与结果保存。',
      })
    }
    const memory = snapshot.monitor.memory?.usedPercent
    if (memory != null && memory >= 90) alerts.push({
      id: 'memory', tone: 'warning', href: '#/system-monitor',
      title: `服务器内存使用率 ${memory.toFixed(1)}%`, detail: '持续偏高时请检查后端进程与托管浏览器。',
    })
  }
  if (snapshot.usage && snapshot.usage.failed > 0) alerts.push({
    id: 'usage-failed', tone: 'warning', href: failedTodayHref(snapshot.usage.date),
    title: `今日有 ${snapshot.usage.failed} 条失败请求`, detail: `今日共 ${snapshot.usage.total} 条请求，点击查看失败原因。`,
  })
  for (const [source, message] of Object.entries(snapshot.errors) as [OpsSource, string][]) {
    alerts.push({ id: `error-${source}`, tone: 'info', href: sourceLabels[source].href, title: `无法读取${sourceLabels[source].label}`, detail: message })
  }
  return alerts
}

export function alertCount(alerts: OpsAlert[]) {
  return alerts.filter(alert => alert.tone !== 'info').length
}

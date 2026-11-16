// 概览页运营状态卡片：由外壳快照推导，纯函数。
import { failedTodayHref, poolSummary, routeHealth, type OpsSnapshot } from '../../logic/opsAlerts'

export type Tone = 'normal' | 'warning' | 'danger' | 'unknown'

function usageTone(value: number | null | undefined): Tone {
  return value == null ? 'unknown' : value >= 90 ? 'danger' : value >= 75 ? 'warning' : 'normal'
}

function percent(value: number | null | undefined) {
  return value == null ? '—' : `${value.toFixed(1)}%`
}

export function opsCards(snapshot: OpsSnapshot) {
  const usage = snapshot.usage
  const pool = snapshot.pool ? poolSummary(snapshot.pool) : null
  const monitor = snapshot.monitor
  const root = monitor?.disks.find(disk => disk.mount === '/') ?? monitor?.disks[0]
  const groups = snapshot.routes ? routeHealth(snapshot.routes) : null
  return {
    usage: usage && {
      total: usage.total,
      failed: usage.failed,
      totalHref: `#/usage-records?from=${usage.date}&to=${usage.date}`,
      failedHref: failedTodayHref(usage.date),
      rate: usage.total ? `${((1 - usage.failed / usage.total) * 100).toFixed(1)}%` : '—',
    },
    usageError: snapshot.errors.usage ?? '',
    pool,
    poolError: snapshot.errors.pool ?? '',
    server: monitor && {
      host: monitor.hostname || '服务器',
      meters: [
        { label: 'CPU', value: percent(monitor.cpu.usagePercent), progress: monitor.cpu.usagePercent ?? 0, tone: usageTone(monitor.cpu.usagePercent) },
        { label: '内存', value: percent(monitor.memory?.usedPercent), progress: monitor.memory?.usedPercent ?? 0, tone: usageTone(monitor.memory?.usedPercent) },
        { label: `磁盘 ${root?.mount ?? ''}`.trim(), value: percent(root?.usedPercent), progress: root?.usedPercent ?? 0, tone: usageTone(root?.usedPercent) },
      ],
    },
    monitorError: snapshot.errors.monitor ?? '',
    routes: groups && {
      total: groups.length,
      enabled: groups.filter(group => group.enabled).length,
      unhealthy: groups.filter(group => group.enabled && group.blocked > 0),
    },
    routesError: snapshot.errors.routes ?? '',
  }
}

export type OpsCards = ReturnType<typeof opsCards>

import type { SystemSnapshot } from '../../../../api/systemMonitor'

export function bytes(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—'
  if (value === 0) return '0 B'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  const index = Math.min(Math.floor(Math.log(Math.max(value, 1)) / Math.log(1024)), units.length - 1)
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}
function percent(value: number | null | undefined) { return value == null ? '—' : `${value.toFixed(1)}%` }
function uptime(seconds: number | null | undefined) {
  if (seconds == null) return '—'
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24)
  return days ? `${days} 天 ${hours % 24} 小时` : hours ? `${hours} 小时 ${minutes % 60} 分` : `${minutes} 分钟`
}
function tone(used: number | null | undefined) { return used == null ? 'unknown' : used >= 90 ? 'danger' : used >= 75 ? 'warning' : 'normal' }

export function monitorView(data: SystemSnapshot | null) {
  const root = data?.disks.find(disk => disk.mount === '/') ?? data?.disks[0]
  const cards = [
    { title: 'CPU 使用率', value: percent(data?.cpu.usagePercent), detail: data ? `${data.cpu.cores} 个逻辑核心 · 采样间隔平均使用率` : '等待采集', progress: data?.cpu.usagePercent, tone: tone(data?.cpu.usagePercent) },
    { title: '内存使用率', value: percent(data?.memory?.usedPercent), detail: data?.memory ? `${bytes(data.memory.used)} 已用 / ${bytes(data.memory.total)} 总量` : '等待采集', progress: data?.memory?.usedPercent, tone: tone(data?.memory?.usedPercent) },
    { title: '磁盘剩余', value: bytes(root?.available), detail: root ? `${root.mount} · 共 ${bytes(root.total)}` : '暂无磁盘数据', progress: root?.usedPercent, tone: tone(root?.usedPercent) },
    { title: '系统运行时长', value: uptime(data?.uptimeSeconds), detail: data ? `${data.os} / ${data.architecture}` : '等待采集', progress: null, tone: 'normal' },
  ]
  return {
    cards,
    updatedAt: data ? new Date(data.collectedAt).toLocaleString('zh-CN', { hour12: false }) : '尚未采集',
    host: data?.hostname || '服务器',
    disks: (data?.disks ?? []).map(disk => ({ ...disk, totalText: bytes(disk.total), usedText: bytes(disk.used), availableText: bytes(disk.available), percentText: percent(disk.usedPercent), tone: tone(disk.usedPercent) })),
    loads: [{ label: '1 分钟', value: data?.load?.one }, { label: '5 分钟', value: data?.load?.five }, { label: '15 分钟', value: data?.load?.fifteen }].map(item => ({ label: item.label, value: item.value?.toFixed(2) ?? '—' })),
    memory: [
      { label: '物理内存总量', value: bytes(data?.memory?.total) },
      { label: '可用内存', value: bytes(data?.memory?.available) },
      { label: '交换空间总量', value: data?.swap?.total === 0 ? '未启用' : bytes(data?.swap?.total) },
      { label: '交换空间已用', value: bytes(data?.swap?.used) },
    ],
    process: [
      { label: '进程常驻内存（RSS）', value: bytes(data?.process.rss) },
      { label: 'Go 堆已分配', value: bytes(data?.process.heapAllocated) },
      { label: 'Go 堆保留', value: bytes(data?.process.heapReserved) },
      { label: 'Goroutine 数量', value: data?.process.goroutines.toLocaleString() ?? '—' },
      { label: '垃圾回收次数', value: data?.process.gcCount.toLocaleString() ?? '—' },
      { label: '后端运行时长', value: uptime(data?.process.uptimeSeconds) },
    ],
  }
}

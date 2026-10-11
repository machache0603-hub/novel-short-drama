import { request } from './http'

export interface Capacity {
  total: number
  used: number
  available: number
  usedPercent: number
}
export interface SystemSnapshot {
  collectedAt: string
  os: string
  architecture: string
  hostname: string
  uptimeSeconds: number | null
  cpu: { cores: number; usagePercent: number | null; sampleSeconds: number }
  load: { one: number; five: number; fifteen: number } | null
  memory: Capacity | null
  swap: Capacity | null
  disks: (Capacity & { mount: string; filesystem: string })[]
  process: { uptimeSeconds: number; rss: number | null; heapAllocated: number; heapReserved: number; goroutines: number; gcCount: number }
  warnings: string[]
}
export function fetchSystemMonitor(signal: AbortSignal) {
  return request<SystemSnapshot>('/api/admin/system-monitor', { signal, cache: 'no-store' })
}

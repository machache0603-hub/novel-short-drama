import type { VideoProvider } from '../../../../api/videoProviders'

export const MIAOWU = 'miaowu-seedance'
export const YIHONG = 'yihong-seedance'
export const SEEDANCE = 'seedance-video-tasks'

export const protocolLabel = (value: string) => value === MIAOWU ? '喵呜 API · Seedance' : value === YIHONG ? '易红 API · Seedance' : value === SEEDANCE ? 'xuetianai · Seedance 官方 API' : value === 'unified-video-tasks' ? '统一视频任务 API' : value
export const referenceLabel = (item: VideoProvider) => item.protocol === YIHONG ? '后端自动上传至易红' : item.publicBase || '未配置，仅文生视频可用'

export function catalogOptions(provider?: VideoProvider) {
  if (!provider) return []
  const catalog = new Map((provider.catalog ?? []).map(entry => [entry.model, entry]))
  return Array.from(new Set([...catalog.keys(), ...provider.models])).map(model => {
    const entry = catalog.get(model)
    const status = entry?.error ? '需适配' : entry ? '' : provider.syncedAt ? '上游已移除' : '待同步确认'
    return { model, status, unavailable: status === '需适配' || status === '上游已移除', detail: entry?.error ?? status }
  })
}

export function syncTime(value?: string) {
  if (!value) return '尚未同步'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { hour12: false })
}

export function providerCard(provider: VideoProvider) {
  return {
    ...provider,
    isMiaowu: provider.protocol === MIAOWU,
    catalogModels: provider.protocol === MIAOWU ? catalogOptions(provider) : provider.models.map(model => ({ model, status: '', unavailable: false, detail: '' })),
    syncTimeLabel: syncTime(provider.syncedAt),
    syncAttemptLabel: syncTime(provider.syncAttemptAt),
  }
}

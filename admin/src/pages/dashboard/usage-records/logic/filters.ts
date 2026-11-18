import type { UsageFilters } from '../../../../api/usageRecords'

export const categoryTabs = [
  { id: 'all', label: '全部' },
  { id: 'text', label: '文本模型' },
  { id: 'image', label: '图片生成' },
  { id: 'video', label: '视频生成' },
  { id: 'system', label: '系统记录' },
]

export const videoChannels = [
  { value: '', label: '全部渠道' },
  { value: 'api', label: 'API 渠道' },
  { value: 'db1', label: 'DB1 网站账号池' },
  { value: 'db2', label: 'DB2 个人原生插件' },
  { value: 'db3', label: 'DB3 画布协议 EXE' },
  { value: 'db4', label: 'DB4 画布协议 Chrome' },
  { value: 'unknown', label: '渠道未记录' },
]

export const textSources = [
  { value: '', label: '全部来源' },
  { value: 'text', label: '文本生成' },
  { value: 'agent', label: '智能助手' },
  { value: 'assist', label: 'AI 辅助' },
]

export function usageCategory(filters: UsageFilters) {
  if (filters.category) return filters.category
  if (filters.kind === 'agent' || filters.kind === 'assist') return 'text'
  if (filters.kind === 'workflow') return 'system'
  return filters.kind || 'all'
}

export function usagePeriod(filters: UsageFilters) {
  return filters.period ?? (filters.from || filters.to ? 'custom' : '')
}

export function usageSummaryKey(filters: UsageFilters) {
  return JSON.stringify([filters.query.trim(), filters.userId, filters.kind, filters.status, filters.category, filters.model?.trim(), filters.channel])
}

// 地址中的查询串（如 #/usage-records?status=failed&from=2026-11-16）作为初始筛选条件。
export function filtersFromQuery(query: string): UsageFilters {
  const params = new URLSearchParams(query)
  const date = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''
  const userId = params.get('userId') ?? ''
  const category = params.get('category') ?? ''
  const model = params.get('model')?.trim()
  const channel = params.get('channel') ?? ''
  const period = params.get('period')
  const kind = params.get('kind') ?? ''
  return {
    query: (params.get('q') ?? '').slice(0, 200),
    userId: /^\d+$/.test(userId) ? userId : '',
    kind,
    status: params.get('status') ?? '',
    from: date(params.get('from')),
    to: date(params.get('to')),
    ...(category !== 'all' && categoryTabs.some(tab => tab.id === category) ? { category } : {}),
    ...(model ? { model: model.slice(0, 256) } : {}),
    ...(channel && videoChannels.some(item => item.value === channel) ? { channel } : {}),
    ...(period === '24h' || period === '30d' ? { period } : {}),
  }
}

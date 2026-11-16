import type { UsageFilters } from '../../../../api/usageRecords'

// 地址中的查询串（如 #/usage-records?status=failed&from=2026-11-16）作为初始筛选条件。
export function filtersFromQuery(query: string): UsageFilters {
  const params = new URLSearchParams(query)
  const date = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''
  const userId = params.get('userId') ?? ''
  return {
    query: (params.get('q') ?? '').slice(0, 200),
    userId: /^\d+$/.test(userId) ? userId : '',
    kind: params.get('kind') ?? '',
    status: params.get('status') ?? '',
    from: date(params.get('from')),
    to: date(params.get('to')),
  }
}

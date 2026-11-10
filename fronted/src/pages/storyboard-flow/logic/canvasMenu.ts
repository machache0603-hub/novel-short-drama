import type { ApiWfListItem } from '../../../api/workflow'

export function orderedCanvases(items: ApiWfListItem[], currentId: string, frozenOrder: string[] = []) {
  const ranks = new Map(frozenOrder.map((id, index) => [id, index]))
  return [...items].sort((a, b) => {
    if (ranks.size) {
      const rank = (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity)
      if (rank && !Number.isNaN(rank)) return rank
    }
    if (a.id === currentId) return -1
    if (b.id === currentId) return 1
    return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)
  })
}

export function filterCanvases<T extends ApiWfListItem>(items: T[], query: string) {
  const terms = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return items.filter(item => terms.every(term => (item.name || '未命名画布').normalize('NFKC').toLocaleLowerCase().includes(term)))
}

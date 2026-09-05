export type PagerItem = number | '…'

// 分页序列:首末页 + 当前页邻域,间隔以省略号折叠。
export function buildPager(page: number, totalPages: number): PagerItem[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)
  const shown = new Set([1, totalPages, page - 1, page, page + 1])
  const items: PagerItem[] = []
  let prev = 0
  for (let n = 1; n <= totalPages; n++) {
    if (!shown.has(n)) continue
    if (n - prev > 1) items.push('…')
    items.push(n)
    prev = n
  }
  return items
}

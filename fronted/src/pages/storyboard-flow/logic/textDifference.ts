import { useMemo } from 'react'

// 线性比较首尾公共文本；长提示词也不构造 O(n²) 的差异矩阵。
export function textDifference(before: string, after: string) {
  let start = 0, end = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  if (start && /[\uD800-\uDBFF]/.test(before[start - 1])) start--
  while (end < before.length - start && end < after.length - start && before[before.length - end - 1] === after[after.length - end - 1]) end++
  if (end && /[\uDC00-\uDFFF]/.test(before[before.length - end])) end--
  return { changed: before !== after, prefix: before.slice(0, start), removed: before.slice(start, before.length - end), added: after.slice(start, after.length - end), suffix: end ? before.slice(-end) : '' }
}

export function useTextDifference(before: string, after: string) { return useMemo(() => textDifference(before, after), [before, after]) }

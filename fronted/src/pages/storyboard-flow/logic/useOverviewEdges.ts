import { useEffect, useMemo, useRef } from 'react'
import type { EdgeView } from './types'
import { useStableEvent } from './useStableEvent'

interface IndexedEdge { edge: EdgeView; index: number }
export function overviewEdgeGroups(edges: IndexedEdge[]) {
  const groups = new Map<string, { key: string; kind: string; version: boolean; selected: boolean; d: string; indices: number[] }>()
  for (const { edge, index } of edges) {
    const kind = edge.kind === 'active' || edge.inputHighlighted ? 'active' : edge.kind
    const key = `${edge.selected ? 'selected' : kind}:${!!edge.version}`
    const group = groups.get(key) ?? { key, kind, version: !!edge.version, selected: edge.selected, d: '', indices: [] }
    group.d += edge.d + ' '; group.indices.push(index); groups.set(key, group)
  }
  return [...groups.values()]
}

export function useOverviewEdges(edges: IndexedEdge[]) {
  const groups = useMemo(() => overviewEdgeGroups(edges), [edges])
  const root = useRef<SVGGElement | null>(null), cleanup = useRef<(() => void) | undefined>(undefined)
  const onPaint = useStableEvent((event: Event) => {
    const routes = (event as CustomEvent<{ d: string }[]>).detail
    for (const group of groups) {
      const path = root.current?.querySelector<SVGPathElement>(`[data-overview-edge="${group.key}"]`)
      path?.setAttribute('d', group.indices.map(index => routes[index]?.d ?? '').join(' '))
    }
  })
  const setEdgesEl = useStableEvent((el: SVGGElement | null) => {
    cleanup.current?.(); root.current = el
    const wrap = el?.closest('[data-canvas-connecting]')
    wrap?.addEventListener('flowedgepaint', onPaint)
    cleanup.current = () => wrap?.removeEventListener('flowedgepaint', onPaint)
  })
  useEffect(() => () => cleanup.current?.(), [])
  return { groups, setEdgesEl }
}

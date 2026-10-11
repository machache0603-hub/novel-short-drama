import { useEffect, useMemo, useRef, useState } from 'react'
import type { EdgeView, NodeView } from './types'
import { useStableEvent } from './useStableEvent'
import { nodeBounds, type NodeBox } from './graph'

export interface CanvasViewport { x: number; y: number; width: number; height: number; zoom: number }
const INITIAL: CanvasViewport = { x: 0, y: 0, width: 1600, height: 1000, zoom: 1 }

export function intersects(node: NodeBox, view: CanvasViewport, padding = 260) {
  const bounds = nodeBounds(node)
  return bounds.right >= view.x - padding && bounds.left <= view.x + view.width + padding &&
    bounds.bottom >= view.y - padding && bounds.top <= view.y + view.height + padding
}

export function useCanvasWindow(nodes: NodeView[], edges: EdgeView[], setWrap: (el: HTMLDivElement | null) => void) {
  const [viewport, setViewport] = useState(INITIAL)
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanup.current?.(), [])
  const onView = useStableEvent((event: Event) => setViewport((event as CustomEvent<CanvasViewport>).detail))
  const setWrapEl = useStableEvent((el: HTMLDivElement | null) => {
    cleanup.current?.()
    if (el) {
      el.addEventListener('flowviewport', onView)
      const resize = new ResizeObserver(() => setWrap(el))
      resize.observe(el)
      cleanup.current = () => { el.removeEventListener('flowviewport', onView); resize.disconnect() }
    } else cleanup.current = null
    setWrap(el)
  })
  const visibleNodes = useMemo(() => nodes.filter((n) => n.selected || n.renaming || intersects(n, viewport)), [nodes, viewport])
  const visibleEdges = useMemo(() => edges.map((edge, index) => ({ edge, index })).filter(({edge}) =>
    !edge.hidden && (edge.selected || !edge.bounds || (edge.bounds.right >= viewport.x - 260 && edge.bounds.left <= viewport.x + viewport.width + 260 && edge.bounds.bottom >= viewport.y - 260 && edge.bounds.top <= viewport.y + viewport.height + 260))), [edges, viewport])
  return { visibleNodes, visibleEdges, setWrapEl, viewport, compact: viewport.zoom <= 0.55 }
}

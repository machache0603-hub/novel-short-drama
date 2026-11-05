import { useEffect, useMemo, useRef, useState } from 'react'
import type { EdgeView, NodeView } from './types'
import { useStableEvent } from './useStableEvent'
import { bufferedViewport, createCanvasViewportSource, INITIAL_VIEWPORT, intersects, needsCanvasWindow, type CanvasViewport } from './canvasWindow'
export { intersects } from './canvasWindow'
export type { CanvasViewport } from './canvasWindow'

export function useCanvasWindow(nodes: NodeView[], edges: EdgeView[], setWrap: (el: HTMLDivElement | null) => void) {
  const [viewport, setViewport] = useState(() => bufferedViewport(INITIAL_VIEWPORT))
  const [viewportSource] = useState(createCanvasViewportSource)
  const windowRef = useRef(viewport)
  const zoomLabel = useRef<HTMLSpanElement | null>(null)
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanup.current?.(), [])
  const onView = useStableEvent((event: Event) => {
    const view = (event as CustomEvent<CanvasViewport>).detail
    viewportSource.publish(view)
    const text = `${Math.round(view.zoom * 100)}%`
    if (zoomLabel.current && zoomLabel.current.textContent !== text) zoomLabel.current.textContent = text
    if (needsCanvasWindow(windowRef.current, view)) {
      windowRef.current = bufferedViewport(view)
      setViewport(windowRef.current)
    }
  })
  const setZoomLabelEl = useStableEvent((el: HTMLSpanElement | null) => {
    zoomLabel.current = el
    if (el) el.textContent = `${Math.round(viewportSource.read().zoom * 100)}%`
  })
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
  const visibleNodes = useMemo(() => nodes.filter((n) => n.selected || n.renaming || n.settingsOpen || intersects(n, viewport, 0)), [nodes, viewport])
  const visibleEdges = useMemo(() => edges.map((edge, index) => ({ edge, index })).filter(({edge}) =>
    !edge.hidden && (edge.selected || !edge.bounds || (edge.bounds.right >= viewport.x && edge.bounds.left <= viewport.x + viewport.width && edge.bounds.bottom >= viewport.y && edge.bounds.top <= viewport.y + viewport.height))), [edges, viewport])
  return { visibleNodes, visibleEdges, setWrapEl, setZoomLabelEl, viewportSource, compact: viewport.zoom <= 0.55 }
}

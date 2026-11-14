import { useEffect, useMemo, useRef, useState } from 'react'
import type { EdgeView, NodeView } from './types'
import { useStableEvent } from './useStableEvent'
import { bufferedViewport, INITIAL_VIEWPORT, intersects, needsCanvasWindow, compactAtZoom, overviewAtZoom, rasterAtZoom, unionCanvasWindow, CANVAS_WINDOW_IDLE_MS, type CanvasViewport } from './canvasWindow'
export { intersects } from './canvasWindow'
export type { CanvasViewport } from './canvasWindow'

export function useCanvasWindow(nodes: NodeView[], edges: EdgeView[], setWrap: (el: HTMLDivElement | null) => void) {
  const [viewport, setViewport] = useState(() => bufferedViewport(INITIAL_VIEWPORT))
  const [compact, setCompact] = useState(false)
  const [overview, setOverview] = useState(false), overviewRef = useRef(false)
  const [raster, setRaster] = useState(false), rasterRef = useRef(false)
  const [detailWindow, setDetailWindow] = useState(viewport), detailRef = useRef(viewport)
  const currentViewport = useRef(INITIAL_VIEWPORT), windowRef = useRef(viewport), compactRef = useRef(false)
  const zoomLabel = useRef<HTMLSpanElement | null>(null), timer = useRef(0)
  const detailTimer = useRef(0)
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => { cleanup.current?.(); window.clearTimeout(timer.current); window.clearTimeout(detailTimer.current) }, [])
  const onView = useStableEvent((event: Event) => {
    const view = (event as CustomEvent<CanvasViewport>).detail
    const zoomChanged = currentViewport.current.zoom !== view.zoom
    currentViewport.current = view
    const text = `${Math.round(view.zoom * 100)}%`
    if (zoomLabel.current && zoomLabel.current.textContent !== text) zoomLabel.current.textContent = text
    const nextCompact = compactAtZoom(compactRef.current, view.zoom)
    if (nextCompact !== compactRef.current) { compactRef.current = nextCompact; setCompact(nextCompact) }
    const requestedOverview = overviewAtZoom(overviewRef.current, view.zoom)
    // 放大手势仍使用已经就绪的概览，停稳后才创建编辑控件和视频播放器。
    const nextOverview = requestedOverview || overviewRef.current
    if (!nextOverview && (overviewRef.current || needsCanvasWindow(detailRef.current, view) || view.zoom > detailRef.current.zoom * 1.5)) {
      detailRef.current = bufferedViewport(view); setDetailWindow(detailRef.current)
    }
    if (nextOverview !== overviewRef.current) { overviewRef.current = nextOverview; setOverview(nextOverview) }
    const nextRaster = rasterAtZoom(rasterRef.current, view.zoom) || rasterRef.current
    if (nextRaster !== rasterRef.current) { rasterRef.current = nextRaster; setRaster(nextRaster) }
    window.clearTimeout(detailTimer.current)
    detailTimer.current = window.setTimeout(() => {
      const latest = currentViewport.current
      const overviewNow = overviewAtZoom(overviewRef.current, latest.zoom)
      const rasterNow = rasterAtZoom(rasterRef.current, latest.zoom)
      if (!overviewNow && overviewRef.current) { detailRef.current = bufferedViewport(latest); setDetailWindow(detailRef.current) }
      if (overviewNow !== overviewRef.current) { overviewRef.current = overviewNow; setOverview(overviewNow) }
      if (rasterNow !== rasterRef.current) { rasterRef.current = rasterNow; setRaster(rasterNow) }
    }, 500)
    if (needsCanvasWindow(windowRef.current, view)) {
      const next = bufferedViewport(view)
      windowRef.current = zoomChanged ? unionCanvasWindow(windowRef.current, next) : next
      setViewport(windowRef.current)
    }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      windowRef.current = bufferedViewport(currentViewport.current)
      setViewport(windowRef.current)
      detailRef.current = windowRef.current; setDetailWindow(detailRef.current)
    }, CANVAS_WINDOW_IDLE_MS)
  })
  const setZoomLabelEl = useStableEvent((el: HTMLSpanElement | null) => {
    zoomLabel.current = el
    if (el) el.textContent = `${Math.round(currentViewport.current.zoom * 100)}%`
  })
  const setWrapEl = useStableEvent((el: HTMLDivElement | null) => {
    cleanup.current?.(); window.clearTimeout(timer.current); window.clearTimeout(detailTimer.current)
    if (el) {
      el.addEventListener('flowviewport', onView)
      const resize = new ResizeObserver(() => setWrap(el))
      resize.observe(el)
      cleanup.current = () => { el.removeEventListener('flowviewport', onView); resize.disconnect() }
    } else cleanup.current = null
    setWrap(el)
  })
  const visibleNodes = useMemo(() => nodes.filter(n => n.selected || n.renaming || n.settingsOpen || intersects(n, viewport, 0)), [nodes, viewport])
  const edgeWindow = overview ? viewport : detailWindow
  const visibleEdges = useMemo(() => edges.map((edge, index) => ({ edge, index })).filter(({ edge }) =>
    !edge.hidden && (edge.selected || !edge.bounds || (edge.bounds.right >= edgeWindow.x && edge.bounds.left <= edgeWindow.x + edgeWindow.width && edge.bounds.bottom >= edgeWindow.y && edge.bounds.top <= edgeWindow.y + edgeWindow.height))), [edges, edgeWindow])
  const detailedIds = useMemo(() => new Set(visibleNodes.filter(node => !overview && intersects(node, detailWindow, 0)).map(node => node.id)), [visibleNodes, overview, detailWindow])
  return { visibleNodes, visibleEdges, setWrapEl, setZoomLabelEl, compact, overview, raster, detailedIds }
}

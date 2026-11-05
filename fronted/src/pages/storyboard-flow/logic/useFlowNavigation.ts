import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { NodeView } from './types'
import { INITIAL_VIEWPORT, type CanvasViewport, type CanvasViewportSource } from './canvasWindow'
import { useStableEvent } from './useStableEvent'
import type { GroupView } from './workflowGroups'

export function minimapBounds(nodes: { x: number; y: number; width: number; height: number }[], view: CanvasViewport) {
  let left = view.x, top = view.y, right = view.x + view.width, bottom = view.y + view.height
  for (const node of nodes) { left = Math.min(left, node.x); top = Math.min(top, node.y); right = Math.max(right, node.x + node.width); bottom = Math.max(bottom, node.y + node.height) }
  return `${left - 80} ${top - 80} ${Math.max(1, right - left + 160)} ${Math.max(1, bottom - top + 160)}`
}
export function useFlowNavigation(canvasNodes: NodeView[], groups: GroupView[], viewportSource: CanvasViewportSource, onNavigate: (x: number, y: number) => void) {
  const [mapOpen, setMapOpen] = useState(true)
  const boxes = useMemo(() => [...canvasNodes, ...groups.filter(group => group.collapsed)], [canvasNodes, groups])
  const bounds = useMemo(() => boxes.length ? [{
    x: Math.min(...boxes.map(box => box.x)), y: Math.min(...boxes.map(box => box.y)),
    width: Math.max(...boxes.map(box => box.x + box.width)) - Math.min(...boxes.map(box => box.x)),
    height: Math.max(...boxes.map(box => box.y + box.height)) - Math.min(...boxes.map(box => box.y)),
  }] : [], [boxes])
  const mapEl = useRef<SVGSVGElement | null>(null)
  const lensEl = useRef<SVGRectElement | null>(null)
  const updateMap = useStableEvent((view: CanvasViewport) => {
    // The hundreds of static node rectangles never rerender on a camera move.
    // Only this lens and the map viewBox change; graph bounds are already cached.
    const box = minimapBounds(bounds, view)
    if (mapEl.current && mapEl.current.getAttribute('viewBox') !== box) mapEl.current.setAttribute('viewBox', box)
    if (lensEl.current) {
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        const value = String(view[key])
        if (lensEl.current.getAttribute(key) !== value) lensEl.current.setAttribute(key, value)
      }
    }
  })
  const setMapEl = useStableEvent((el: SVGSVGElement | null) => { mapEl.current = el; updateMap(viewportSource.read()) })
  const setLensEl = useStableEvent((el: SVGRectElement | null) => { lensEl.current = el; updateMap(viewportSource.read()) })
  useLayoutEffect(() => { updateMap(viewportSource.read()); return viewportSource.subscribe(updateMap) }, [viewportSource, updateMap, bounds])
  const viewBox = useMemo(() => minimapBounds(bounds, INITIAL_VIEWPORT), [bounds])
  function moveMap(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    onNavigate(point.x, point.y)
  }
  function onMapDown(event: PointerEvent<SVGSVGElement>) { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); moveMap(event) }
  function onMapMove(event: PointerEvent<SVGSVGElement>) { if (event.buttons === 1) moveMap(event) }
  function onMapKey(event: KeyboardEvent<SVGSVGElement>) {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!delta) return
    event.preventDefault(); event.stopPropagation()
    const view = viewportSource.read()
    onNavigate(view.x + view.width / 2 + delta[0] * view.width / 4, view.y + view.height / 2 + delta[1] * view.height / 4)
  }
  return { mapOpen, toggleMap: () => setMapOpen(value => !value), viewBox, setMapEl, setLensEl, onMapDown, onMapMove, onMapKey }
}

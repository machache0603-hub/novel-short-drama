import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { NodeView } from './types'
import type { CanvasViewport } from './useCanvasWindow'
import type { GroupView } from './workflowGroups'

export function minimapBounds(nodes: { x: number; y: number; width: number; height: number }[], view: CanvasViewport) {
  let left = view.x, top = view.y, right = view.x + view.width, bottom = view.y + view.height
  for (const node of nodes) { left = Math.min(left, node.x); top = Math.min(top, node.y); right = Math.max(right, node.x + node.width); bottom = Math.max(bottom, node.y + node.height) }
  return `${left - 80} ${top - 80} ${Math.max(1, right - left + 160)} ${Math.max(1, bottom - top + 160)}`
}
export function useFlowNavigation(nodes: NodeView[], canvasNodes: NodeView[], groups: GroupView[], view: CanvasViewport, onLocate: (id: string) => void, onNavigate: (x: number, y: number) => void) {
  const [query, setQuery] = useState('')
  const [mapOpen, setMapOpen] = useState(true)
  const results = useMemo(() => { const q = query.trim().toLocaleLowerCase(); return q ? nodes.filter(node => node.title.toLocaleLowerCase().includes(q)) : [] }, [nodes, query])
  const boxes = useMemo(() => [...canvasNodes, ...groups.filter(group => group.collapsed)], [canvasNodes, groups])
  const viewBox = useMemo(() => minimapBounds(boxes, view), [boxes, view])
  function locate(id: string) { onLocate(id); setQuery('') }
  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation()
    if (event.key === 'Enter' && results.length) { event.preventDefault(); locate(results[0].id) }
    if (event.key === 'Escape') { setQuery(''); event.currentTarget.blur() }
  }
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
    onNavigate(view.x + view.width / 2 + delta[0] * view.width / 4, view.y + view.height / 2 + delta[1] * view.height / 4)
  }
  return { query, setQuery, results: results.slice(0, 50), resultCount: results.length, mapOpen, toggleMap: () => setMapOpen(value => !value), viewBox, locate, onSearchKey, onMapDown, onMapMove, onMapKey }
}

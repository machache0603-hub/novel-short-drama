import { useCanvasSelectionLock } from './useCanvasSelectionLock'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { routeWorkflowEdges } from './edgeRouting'
import { MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM } from './canvasViewport'
import { nodePortViews } from './nodePorts'
import { exampleAssetURL, type PublishedExample } from '../../../api/exampleCanvas'

export function useExampleCanvasPreview(example: PublishedExample) {
 const { lockSelection, unlockSelection } = useCanvasSelectionLock()
 const [selected, setSelected] = useState('')
 const opener = useRef<HTMLElement | null>(null)
 const [zoom, setZoom] = useState(1)
 const [pan, setPan] = useState({ x: 0, y: 0 })
 const [drag, setDrag] = useState<{ x: number; y: number; px: number; py: number; scale: number } | null>(null)
 const view = useMemo(() => {
  const workflow = example.detail.workflow
  const nodes = workflow.nodes.map(node => {
   const result = example.detail.lastRun?.states[node.id]
   const image = node.imageHistory?.find(image => image.id === node.imageCurrentId) ?? node.imageHistory?.at(-1)
   const media = image?.attachment ?? (node.mediaDisplayOnly ? node.attachments?.[0] : undefined)
   const assetId = media?.assetId || result?.outputAssetId
   const mime = media?.mime || result?.outputMime || (media?.kind === 'img' ? 'image/' : media?.kind === 'video' ? 'video/' : media?.kind === 'audio' ? 'audio/' : '')
   const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'text'
   const text = node.videoInputOverride ?? node.image?.prompt ?? (node.input || node.instr)
   return { ...nodePortViews(node, { width: 236, height: 178 }), width: 236, height: 178, id: node.id, x: node.x, y: node.y, title: node.title, text, instructions: node.instructions, output: result?.output ?? '', kind, url: assetId ? exampleAssetURL(example.revision, assetId) : '', role: node.role || 'work' }
  })
  const map = new Map(nodes.map(node => [node.id, node]))
  const routes = routeWorkflowEdges(workflow.edges, map)
  const edges = workflow.edges.flatMap((edge, index) => {
   const from = map.get(edge.from), to = map.get(edge.to)
   if (!from || !to) return []
   return [{ id: index, d: routes[index].d, version: edge.kind === 'version' }]
  })
  const groups = (workflow.groups ?? []).flatMap(group => {
   const members = group.nodeIds.flatMap(id => map.get(id) ? [map.get(id)!] : [])
   if (!members.length) return []
   const x = Math.min(...members.map(node => node.x))-20, y = Math.min(...members.map(node => node.y))-42
   return [{ id: group.id, name: group.name, x, y, width: Math.max(...members.map(node => node.x+256))-x, height: Math.max(...members.map(node => node.y+198))-y }]
  })
  const routeBounds = routes.flatMap(route => route.bounds ? [route.bounds] : [])
  const left = Math.min(0, ...nodes.map(node => node.x), ...routeBounds.map(bounds => bounds.left)) - 70
  const top = Math.min(0, ...nodes.map(node => node.y), ...routeBounds.map(bounds => bounds.top)) - 70
  const width = Math.max(600, ...nodes.map(node => node.x + 306 - left), ...routeBounds.map(bounds => bounds.right + 70 - left))
  const height = Math.max(380, ...nodes.map(node => node.y + 245 - top), ...routeBounds.map(bounds => bounds.bottom + 70 - top))
  return { nodes, edges, groups, left, top, width, height }
 }, [example])
 const width = view.width / zoom, height = view.height / zoom
 const viewBox = `${view.left + (view.width-width)/2 + pan.x} ${view.top + (view.height-height)/2 + pan.y} ${width} ${height}`
 function pointerDown(event: PointerEvent<SVGSVGElement>) {
  if (event.button !== 0 || !event.isPrimary) return
  lockSelection(event.pointerId, () => setDrag(null))
  if ((event.target as Element).closest('foreignObject')) return
  event.preventDefault()
  event.currentTarget.setPointerCapture(event.pointerId)
  const box = event.currentTarget.getBoundingClientRect()
  setDrag({ x: event.clientX, y: event.clientY, px: pan.x, py: pan.y, scale: Math.max(width/box.width, height/box.height) })
 }
 function pointerMove(event: PointerEvent<SVGSVGElement>) { if (drag) setPan({ x: drag.px-(event.clientX-drag.x)*drag.scale, y: drag.py-(event.clientY-drag.y)*drag.scale }) }
 function pointerUp() { unlockSelection(); setDrag(null) }
 function select(id: string) { opener.current = document.activeElement as HTMLElement; setSelected(id) }
 function close() { setSelected(''); opener.current?.focus() }
 function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.stopPropagation(); close() }
  if (event.key === 'Tab') {
   const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button,a[href],audio[controls],video[controls],[tabindex="0"]'))
   const first = items[0], last = items.at(-1)
   if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
   else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
 }
 function fit() { setZoom(1); setPan({ x: 0, y: 0 }) }
 const active = view.nodes.find(node => node.id === selected)
 return { ...view, viewBox, active, select, close, onKeyDown, pointerDown, pointerMove, pointerUp, fit, zoomIn: () => setZoom(value => Math.min(MAX_CANVAS_ZOOM,value*1.2)), zoomOut: () => setZoom(value => Math.max(MIN_CANVAS_ZOOM,value/1.2)), zoomLabel: `${Math.round(zoom*100)}%` }
}

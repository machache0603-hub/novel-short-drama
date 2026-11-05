import type { FlowEdge, FlowNode, PortDirection } from './types'
import { edgePortId, nodePorts, portSide } from './nodePorts'
import { wouldCycle } from './graph'

export type CanvasSide = 'left' | 'right'
export const CANVAS_PORT_OUTSET = 16
export interface CanvasDrop { id: string; side: CanvasSide; port: HTMLElement | null }
export function canvasSide(value: string | undefined): CanvasSide | undefined {
  return value === 'left' || value === 'right' ? value : undefined
}

export function edgeTouchesSide(edge: FlowEdge, node: FlowNode, side: CanvasSide) {
  function matches(direction: PortDirection, id: string | undefined, explicit: CanvasSide | undefined) {
    const port = nodePorts(node, direction).find(p => p.id === edgePortId(node, direction, id))
    return (explicit || portSide(port ?? {}, direction)) === side
  }
  return (edge.from === node.id && matches('output', edge.fromPort, edge.fromSide)) || (edge.to === node.id && matches('input', edge.toPort, edge.toSide))
}

// Physical sides are neutral. Drag origin supplies output; drop target consumes it.
// Reuse logical ports for old definitions; restore a default only if explicitly empty.
export function connectCanvasNodes(nodes: FlowNode[], edges: FlowEdge[], from: string, to: string, fromSide: CanvasSide, toSide: CanvasSide) {
  if (from === to) return { error: '不能连接任务自身' }
  const source = nodes.find(n => n.id === from), target = nodes.find(n => n.id === to)
  if (!source || !target) return { error: '任务已不存在' }
  if (edges.some(e => e.from === from && e.to === to && e.kind !== 'version')) return { error: '这两个任务已连接' }
  if (wouldCycle(edges, from, to)) return { error: '不能连接：会形成环路' }
  const output = nodePorts(source, 'output')[0] ?? { id: 'output', name: '输出' }
  const input = nodePorts(target, 'input')[0] ?? { id: 'input', name: '输入' }
  const nextNodes = nodes.map(n => n.id === from && !nodePorts(n, 'output').length ? { ...n, outputs: [output] } : n.id === to && !nodePorts(n, 'input').length ? { ...n, inputs: [input] } : n)
  const edge: FlowEdge = { from, to, fromPort: output.id, toPort: input.id, fromSide, toSide }
  return { nodes: nextNodes, edges: [...edges, edge] }
}

// Pair opposite sides for new drags. Pointer position and previously hovered
// ports must not change the receiving side when crossing the target card.
export function canvasDropTarget(hit: Element | null, targetSide: CanvasSide): CanvasDrop | null {
  const node = hit?.closest<HTMLElement>('[data-node-id]')
  if (!node?.dataset.nodeId) return null
  const port = node.querySelector<HTMLElement>(`[data-canvas-port][data-port-id="${targetSide}"]`)
  return port ? { id: node.dataset.nodeId, side: targetSide, port } : null
}

// Probe a small screen-space halo; work stays bounded by eight hit tests, rather
// than reading the layout of every port on a large canvas on each pointer move.
export function nearbyCanvasDropTarget(clientX: number, clientY: number, sourceId: string, sourceSide: CanvasSide): CanvasDrop | null {
  const targetSide = sourceSide === 'right' ? 'left' : 'right'
  const hit = canvasDropTarget(document.elementFromPoint(clientX, clientY), targetSide)
  if (hit) return hit.id === sourceId ? null : hit
  let closest: CanvasDrop | null = null, distance = 28
  for (const [dx, dy] of [[-20, 0], [20, 0], [0, -20], [0, 20], [-14, -14], [-14, 14], [14, -14], [14, 14]]) {
    const drop = canvasDropTarget(document.elementFromPoint(clientX + dx, clientY + dy), targetSide)
    if (!drop?.port || drop.id === sourceId) continue
    const rect = drop.port.getBoundingClientRect()
    const x = rect.left + rect.width / 2 + (drop.side === 'left' ? -CANVAS_PORT_OUTSET : CANVAS_PORT_OUTSET)
    const y = rect.top + rect.height / 2
    const gap = Math.hypot(clientX - x, clientY - y)
    if (gap < distance) { closest = drop; distance = gap }
  }
  return closest
}

import type { FlowEdge, FlowNode, PortDirection } from './types'
import { edgePortId, nodePorts, portSide } from './nodePorts'
import { wouldCycle } from './graph'

export type CanvasSide = 'left' | 'right'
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

// A precise port drop keeps that side; the card body snaps to its nearest side.
export function canvasDropTarget(hit: Element | null, clientX: number) {
  const node = hit?.closest<HTMLElement>('[data-node-id]')
  if (!node?.dataset.nodeId) return null
  const explicit = hit?.closest<HTMLElement>('[data-canvas-port]')
  const bounds = node.getBoundingClientRect()
  const side = canvasSide(explicit?.dataset.portId) ?? (clientX < bounds.left + bounds.width / 2 ? 'left' : 'right')
  const port = explicit ?? node.querySelector<HTMLElement>(`[data-canvas-port][data-port-id="${side}"]`)
  return { id: node.dataset.nodeId, side, port }
}

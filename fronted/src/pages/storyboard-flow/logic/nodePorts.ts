import type { Size } from './graph'
import type { FlowEdge, FlowNode, NodePort, NodePortView, PortDirection, PortSide } from './types'

export const MAX_NODE_PORTS = 8
export const PORT_SIDES: { value: PortSide; label: string }[] = [
  { value: 'left', label: '左侧' }, { value: 'right', label: '右侧' },
  { value: 'top', label: '上方' }, { value: 'bottom', label: '下方' },
]

export function portSide(port: Pick<NodePort, 'side'>, direction: PortDirection): PortSide {
  return port.side === 'left' || port.side === 'right' ? port.side : (direction === 'input' ? 'left' : 'right')
}

// 未配置/null 表示旧图默认接口；[] 明确表示这一侧不提供接口。
export function nodePorts(node: Pick<FlowNode, 'inputs' | 'outputs'>, direction: PortDirection): NodePort[] {
  return (direction === 'input' ? node.inputs : node.outputs) ?? [{ id: direction, name: direction === 'input' ? '输入' : '输出' }]
}

export function edgePortId(node: Pick<FlowNode, 'inputs' | 'outputs'>, direction: PortDirection, id?: string) {
  return id || nodePorts(node, direction)[0]?.id || ''
}

// 输入/输出按所在边一起排布，避免把两种接口放到同一边时相互重叠。
export function nodePortViews(node: Pick<FlowNode, 'inputs' | 'outputs'>, size: Size, inputConnections?: ReadonlyMap<string, string[]>, outputConnections?: ReadonlyMap<string, string[]>) {
  const inputPorts = nodePorts(node, 'input').map((port) => ({ ...port, side: portSide(port, 'input'), offset: 0, connections: inputConnections?.get(port.id) ?? [] }))
  const outputPorts = nodePorts(node, 'output').map((port) => ({ ...port, side: portSide(port, 'output'), offset: 0, connections: outputConnections?.get(port.id) ?? [] }))
  for (const port of [...inputPorts, ...outputPorts]) port.offset = size.height / 2
  const canvasPorts: NodePortView[] = (['left', 'right'] as const).map(side => ({ id: side, name: side === 'left' ? '左侧连接点' : '右侧连接点', side, offset: size.height / 2, connections: [...(inputConnections?.get('@' + side) ?? []), ...(outputConnections?.get('@' + side) ?? [])] }))
  return { inputPorts, outputPorts, canvasPorts }
}

export function portConnections(nodes: ReadonlyMap<string, FlowNode>, edges: FlowEdge[]) {
  const inputs = new Map<string, Map<string, string[]>>()
  const outputs = new Map<string, Map<string, string[]>>()
  function add(index: Map<string, Map<string, string[]>>, id: string, port: string, label: string) {
    const ports = index.get(id) ?? new Map<string, string[]>()
    const labels = ports.get(port) ?? []
    labels.push(label)
    ports.set(port, labels)
    index.set(id, ports)
  }
  for (const edge of edges) {
    const from = nodes.get(edge.from); const to = nodes.get(edge.to)
    if (!from || !to) continue
    const outputId = edgePortId(from, 'output', edge.fromPort)
    const inputId = edgePortId(to, 'input', edge.toPort)
    const output = nodePorts(from, 'output').find((port) => port.id === outputId)
    const input = nodePorts(to, 'input').find((port) => port.id === inputId)
    if (!output || !input) continue
    add(inputs, to.id, input.id, `${from.title} · ${output.name}`)
    add(outputs, from.id, output.id, `${to.title} · ${input.name}`)
    add(inputs, to.id, '@' + (edge.toSide || portSide(input, 'input')), from.title)
    add(outputs, from.id, '@' + (edge.fromSide || portSide(output, 'output')), to.title)
  }
  return { inputs, outputs }
}

export function withoutPortEdges(nodes: FlowNode[], edges: FlowEdge[], nodeId: string, direction: PortDirection, portId: string) {
  const node = nodes.find((item) => item.id === nodeId)
  if (!node) return edges
  return edges.filter((edge) => direction === 'input'
    ? edge.to !== nodeId || edgePortId(node, direction, edge.toPort) !== portId
    : edge.from !== nodeId || edgePortId(node, direction, edge.fromPort) !== portId)
}

export function duplicatePortEdge(nodes: ReadonlyMap<string, FlowNode>, edges: FlowEdge[], candidate: FlowEdge) {
  const from = nodes.get(candidate.from); const to = nodes.get(candidate.to)
  if (!from || !to) return false
  return edges.some((edge) => edge.from === candidate.from && edge.to === candidate.to
    && edgePortId(from, 'output', edge.fromPort) === edgePortId(from, 'output', candidate.fromPort)
    && edgePortId(to, 'input', edge.toPort) === edgePortId(to, 'input', candidate.toPort))
}

export function upstreamNodeIndex(edges: FlowEdge[]) {
  const index = new Map<string, string[]>()
  const seen = new Map<string, Set<string>>()
  for (const edge of edges) {
    if (edge.kind === 'version') continue
    const sources = seen.get(edge.to) ?? new Set<string>()
    if (sources.has(edge.from)) continue
    sources.add(edge.from)
    seen.set(edge.to, sources)
    const ids = index.get(edge.to) ?? []
    ids.push(edge.from)
    index.set(edge.to, ids)
  }
  return index
}

export function equalPortViews(a: NodePortView[], b: NodePortView[]) {
  return a.length === b.length && a.every((port, index) => {
    const next = b[index]
    return port.id === next.id && port.name === next.name && port.side === next.side && port.offset === next.offset && port.connections.length === next.connections.length && port.connections.every((label, i) => label === next.connections[i])
  })
}

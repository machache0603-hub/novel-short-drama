import type { FlowEdge, FlowNode, NodeRun } from './types'

// 与服务端相同：单节点运行不能隐式扩大为付费下游运行。
export function executionNodeIds(nodes: FlowNode[], edges: FlowEdge[], from: string, mode: 'single' | 'downstream') {
  const execute = new Set(nodes.some(node => node.id === from) ? [from] : [])
  if (from && mode === 'downstream') {
    const next = new Map<string, string[]>()
    for (const edge of edges) {
      if (edge.kind === 'version') continue
      const children = next.get(edge.from) ?? []
      children.push(edge.to)
      next.set(edge.from, children)
    }
    const queue = [from]
    for (let i = 0; i < queue.length; i++) for (const id of next.get(queue[i]) ?? []) {
      if (!execute.has(id)) { execute.add(id); queue.push(id) }
    }
  }
  return execute
}

export function initialRunStates(nodes: FlowNode[], edges: FlowEdge[], previous: Record<string, NodeRun>, from: string, mode: 'single' | 'downstream'): Record<string, NodeRun> {
  const execute = executionNodeIds(nodes, edges, from, mode)
  return Object.fromEntries(nodes.map((node) => {
    const state = previous[node.id]
    return [node.id, execute.has(node.id)
      ? { status: 'queued', output: '', tokens: 0, durationMs: 0 }
      : state?.status === 'done' || state?.status === 'failed' ? { ...state }
      : { status: 'idle', output: '', tokens: 0, durationMs: 0 }]
  }))
}

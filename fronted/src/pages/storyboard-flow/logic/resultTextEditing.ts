import type { FlowNode, NodeRun } from './types'

export function currentTextResult(node: FlowNode, state?: NodeRun) {
  const history = node.resultHistory ?? []
  return history.find(item => item.id === node.resultCurrentId) ?? history.find(item => item.id === state?.generationId) ?? history.findLast(item => item.state.output === state?.output) ?? history.at(-1)
}

export function editResultText(nodes: FlowNode[], id: string, text: string, state?: NodeRun): FlowNode[] {
  const source = nodes.find(node => node.id === id)
  const result = source && currentTextResult(source, state)
  if (!result || result.state.status !== 'done' || result.state.outputAssetId || result.state.outputTruncated || result.state.output === text) return nodes
  return nodes.map(node => ({ ...node,
    ...(node.id === id ? { resultCurrentId: result.id } : {}),
    resultHistory: node.resultHistory?.map(item => item.id === result.id ? { ...item, editBase: item.editBase ?? item.state.output, state: { ...item.state, output: text } } : item),
  }))
}

export function resultTextEdits(nodes: FlowNode[], saved: FlowNode[]) {
  return nodes.flatMap(node => (node.resultHistory ?? []).flatMap(result => {
    if (result.editBase === undefined) return []
    const previous = saved.find(item => item.id === node.id)?.resultHistory?.find(item => item.id === result.id)
    const before = previous?.editBase !== undefined ? previous.state.output : result.editBase
    return before === result.state.output ? [] : [{ nodeId: node.id, resultId: result.id, before, output: result.state.output }]
  })).filter((item, index, all) => all.findIndex(other => other.resultId === item.resultId) === index)
}

export function currentResultStates(nodes: FlowNode[], states: Record<string, NodeRun>) {
  const next = { ...states }
  for (const node of nodes) {
    const result = node.resultHistory?.find(item => item.id === node.resultCurrentId)
    if (result && next[node.id]?.status !== 'running' && next[node.id]?.status !== 'queued' && !(node.role === 'video' && next[node.id]?.status === 'failed')) next[node.id] = result.state
  }
  for (const node of nodes) if (node.autoOutputFor && next[node.autoOutputFor]?.status === 'done') next[node.id] = next[node.autoOutputFor]
  return next
}

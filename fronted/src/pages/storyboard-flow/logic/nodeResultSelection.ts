import type { FlowNode, NodeRun } from './types'
import type { NodeResult } from './nodeResults'
import { adoptImage } from './imageTask'
import { inputPatch } from './taskInput'

export function selectedResultIndex(nodes: Iterable<FlowNode>): ReadonlyMap<string, NodeRun> {
  const index = new Map<string, NodeRun>()
  for (const node of nodes) for (const result of node.resultHistory ?? []) {
    if (!index.has(result.id)) index.set(result.id, result.state)
  }
  return index
}

export function selectedResultState(node: FlowNode, nodes: Iterable<FlowNode>): NodeRun | undefined {
  if (!node.resultCurrentId) return undefined
  for (const source of nodes) {
    const result = source.resultHistory?.find(item => item.id === node.resultCurrentId)
    if (result) return result.state
  }
}

export function resultAdoption(node: FlowNode, result: NodeResult): Partial<FlowNode> {
  if (node.role === 'image') {
    const version = result.imageVersion ?? node.imageHistory?.find(item => item.id === result.id)
    return { ...adoptImage(node, result.id), ...(version?.prompt !== undefined ? { model: version.model ?? node.model, image: { ...node.image, prompt: version.prompt, ...version.params, references: version.references } } : {}) }
  }
  return {
    resultCurrentId: result.id,
    ...(result.prompt !== undefined ? node.role === 'video' ? { videoInputOverride: result.prompt } : inputPatch(result.prompt) : {}),
    ...(result.model ? { model: result.model } : {}),
    ...(node.role === 'video' && result.params ? { video: { ...result.params } } : {}),
  }
}

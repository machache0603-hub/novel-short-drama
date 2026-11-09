import type { FlowNode, NodeAttachment, NodeRun } from './types'
import { buildCanvasSearchTitles, type CanvasSearchEntry } from './canvasSearch'

interface SearchSource {
  workflowId: string
  runId: string
  nodes: readonly FlowNode[]
  upstream: Map<string, string[]>
  states: Record<string, NodeRun>
}

function sameList<T>(a: readonly T[] | undefined, b: readonly T[] | undefined, equal: (left: T, right: T) => boolean): boolean {
  return a === b || (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((item, i) => equal(item, b![i]))
}
function sameAttachment(a: NodeAttachment, b: NodeAttachment) {
  return a === b || a.assetId === b.assetId && a.name === b.name && a.kind === b.kind
}
function sameOutput(a: NodeRun | undefined, b: NodeRun | undefined) {
  return a === b || a?.output === b?.output && a?.outputTruncated === b?.outputTruncated
    && a?.generationId === b?.generationId && a?.outputAssetId === b?.outputAssetId
}
function sameNode(a: FlowNode, b: FlowNode) {
  return a === b || a.id === b.id && a.title === b.title && a.role === b.role
    && a.mediaDisplayOnly === b.mediaDisplayOnly && a.input === b.input && a.instr === b.instr
    && a.instructions === b.instructions && a.videoInputOverride === b.videoInputOverride
    && a.resultCurrentId === b.resultCurrentId && a.imageCurrentId === b.imageCurrentId
    && a.image?.prompt === b.image?.prompt
    && sameList(a.attachments, b.attachments, sameAttachment)
    && sameList(a.image?.references, b.image?.references, sameAttachment)
    && sameList(a.imageHistory, b.imageHistory, (left, right) => left === right || left.id === right.id && sameAttachment(left.attachment, right.attachment))
    && sameList(a.resultHistory, b.resultHistory, (left, right) => left === right || left.id === right.id && left.runId === right.runId
      && left.editBase === right.editBase && sameOutput(left.state, right.state))
}
function sameSource(a: SearchSource, b: SearchSource) {
  return a.workflowId === b.workflowId && a.runId === b.runId && sameList(a.nodes, b.nodes, sameNode)
    && b.nodes.every(node => sameList(a.upstream.get(node.id), b.upstream.get(node.id), (left, right) => left === right)
      && sameOutput(a.states[node.id], b.states[node.id]))
}

// One snapshot per mounted canvas. Compare only fields consumed by search/hydration;
// progress, queue, billing, layout and selection must not discard loaded full text.
// String equality avoids normalizing/serializing every long prompt on every tick.
export function createCanvasSearchSource() {
  let previous: SearchSource | undefined
  let index: CanvasSearchEntry[] = []
  return (workflowId: string, nodes: readonly FlowNode[], upstream: Map<string, string[]>, states: Record<string, NodeRun>, runId: string) => {
    const next = { workflowId, nodes, upstream, states, runId }
    if (!previous || !sameSource(previous, next)) index = buildCanvasSearchTitles(nodes)
    previous = next
    return index
  }
}

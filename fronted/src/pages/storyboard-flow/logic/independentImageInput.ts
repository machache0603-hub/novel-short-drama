import type { ApiImageSubmissionRequest, ApiWfNode } from '../../../api/workflow'
import type { FlowEdge, FlowNode } from './types'
import { nodeTaskDraft } from './nodeTaskDraft'

export interface IndependentImageInput {
  node?: FlowNode
  sources: FlowNode[]
  edges: FlowEdge[]
}

// 生图只读取当前块的手选参考和直接非版本入边来源的当前采用图片；不展开历史上游或无关任务。
export function independentImageInput(nodeId: string, nodes: readonly FlowNode[], edges: readonly FlowEdge[]): IndependentImageInput {
  const node = nodes.find(item => item.id === nodeId)
  if (!node || node.role !== 'image' || node.imageDisplayOnly || node.mediaDisplayOnly) return { sources: [], edges: [] }
  const incoming = edges.filter(edge => edge.to === nodeId && edge.kind !== 'version')
  const byId = new Map(nodes.map(item => [item.id, item]))
  const sources: FlowNode[] = [], seen = new Set<string>()
  for (const edge of incoming) {
    const source = byId.get(edge.from)
    if (source && !seen.has(source.id)) { seen.add(source.id); sources.push(source) }
  }
  return { node, sources, edges: incoming }
}

// 只附带本地新增的上传/资产库版本元数据，供服务器建立选择；生成版本和快照始终以服务器为准。
export function imageTaskDraft(node: FlowNode): ApiWfNode {
  const draft = nodeTaskDraft(node)
  if (node.role !== 'image') return draft
  const imageHistory = (node.imageHistory ?? []).filter(version => version.source !== 'generated')
    .map(version => ({ id: version.id, source: version.source, createdAt: version.createdAt, attachment: { ...version.attachment } }))
  return imageHistory.length ? { ...draft, imageHistory } : draft
}

export function imageSubmissionRequest(submissionId: string, input: IndependentImageInput): ApiImageSubmissionRequest {
  if (!input.node) throw new Error('要生成的图片任务不存在。')
  return {
    submissionId,
    node: imageTaskDraft(input.node),
    baseRevision: input.node.taskRevision,
    inputs: input.sources.map(source => ({ node: imageTaskDraft(source), baseRevision: source.taskRevision })),
    edges: input.edges.map(edge => ({ ...edge })),
  }
}

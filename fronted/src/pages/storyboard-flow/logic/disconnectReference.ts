import type { EditableGraph } from './editHistory'
import { currentImage } from './imageTask'
import type { FlowEdge, FlowNode, NodeAttachment } from './types'

interface ReferenceIdentity extends NodeAttachment { sourceId?: string; label: string }

// 与生成收集顺序一致：本任务素材优先，然后是直接连线；历史仅用作当前图别名。
function referenceIdentities(target: FlowNode, nodes: FlowNode[], edges: FlowEdge[]) {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const items: ReferenceIdentity[] = [], assets = new Map<string, string>()
  const aliases: [string, string][] = []
  function append(node: FlowNode, attachments: NodeAttachment[], own: boolean) {
    for (const attachment of attachments) {
      const label = !own && node.role === 'image' ? node.title.trim() || attachment.name : attachment.name
      if (!assets.has(attachment.assetId)) {
        assets.set(attachment.assetId, label)
        items.push({ ...attachment, label, ...(own ? {} : { sourceId: node.id }) })
      }
      if (!own && node.role === 'image') {
        for (const version of node.imageHistory ?? []) aliases.push([version.attachment.assetId, label])
      }
    }
  }
  append(target, target.role === 'image' ? target.image?.references ?? [] : target.attachments ?? [], true)
  for (const edge of edges) {
    if (edge.to !== target.id || edge.kind === 'version') continue
    const source = byId.get(edge.from)
    if (!source) continue
    const image = source.role === 'image' ? currentImage(source) : undefined
    const attachments = source.role === 'image' ? image ? [image.attachment] : [] : (source.attachments ?? [])
      .filter(item => item.kind === 'img' || (target.role !== 'image' && source.mediaDisplayOnly && (item.kind === 'audio' || item.kind === 'video')))
    append(source, attachments, false)
  }
  for (const [id, label] of aliases) if (!assets.has(id)) assets.set(id, label)
  return { items, assets }
}

// 一次切断该来源到当前任务的所有普通端口连线；调用方将节点与边同次记入撤销历史。
export function disconnectReferenceSource(graph: EditableGraph, targetId: string, sourceId: string): EditableGraph {
  const edges = graph.edges.filter(edge => edge.kind === 'version' || edge.from !== sourceId || edge.to !== targetId)
  if (edges.length === graph.edges.length) return graph
  const target = graph.nodes.find(node => node.id === targetId)
  if (!target) return graph
  const source = graph.nodes.find(node => node.id === sourceId)
  const before = referenceIdentities(target, graph.nodes, graph.edges)
  const after = referenceIdentities(target, graph.nodes, edges)
  const orphaned = (id: string) => before.assets.has(id) && !after.assets.has(id)
  const imageSlots = before.items.filter(item => item.kind === 'img')
  function clean(text: string) {
    // 先固定旧数字引用的身份，避免删除第一张后 @图片2 悄悄指向原来的第三张。
    const stable = target?.role === 'image' ? text.replace(/\{\{[^{}]*\}\}|@图片(\d+)(?!\d)/g, (token, value: string | undefined) => {
      if (value === undefined) return token
      const ref = imageSlots[Number(value) - 1]
      return ref ? ref.sourceId ? `{{图片:${ref.sourceId}:${ref.name}}}` : `{{参考图:${ref.assetId}}}` : token
    }) : text
    return stable.replace(/\{\{(图片|任务|参考图|附件)[:：]\s*([^{}]+?)\s*\}\}/g, (token, kind: string, value: string) => {
      if (kind === '图片' || kind === '任务') {
        const parts = value.match(/^([^:：]+?)\s*[:：]\s*([\s\S]*)$/)
        if (!parts || parts[1].trim() !== sourceId) return token
        return kind === '任务' || source?.role === 'image' ? source?.title.trim() || parts[2].trim() : parts[2].trim()
      }
      const id = value.trim()
      if (kind === '参考图') return orphaned(id) ? before.assets.get(id)! : token
      const lost = before.items.find(item => item.name === id)
      return lost && !after.items.some(item => item.name === id) ? lost.label : token
    })
  }
  const patch: Partial<FlowNode> = {}
  for (const field of ['input', 'instr', 'instructions', 'videoInputOverride'] as const) {
    const value = target[field]
    if (typeof value !== 'string') continue
    const next = clean(value)
    if (next !== value) patch[field] = next
  }
  if (typeof target.image?.prompt === 'string') {
    const prompt = clean(target.image.prompt)
    if (prompt !== target.image.prompt) patch.image = { ...target.image, prompt }
  }
  if (target.video) {
    const video = { ...target.video }
    let changed = false
    for (const field of ['firstFrameAssetId', 'lastFrameAssetId'] as const) {
      if (video[field] && orphaned(video[field])) { video[field] = ''; changed = true }
    }
    if (changed) patch.video = video
  }
  const nodes = Object.keys(patch).length ? graph.nodes.map(node => node.id === targetId ? { ...node, ...patch } : node) : graph.nodes
  return { ...graph, nodes, edges }
}

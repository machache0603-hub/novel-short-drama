import { assetPreviewUrl } from '../../../api/asset'
import { imageNodeName, imageNodeReference, imageNodeToken } from './imageNaming'
import type { FlowNode, FlowEdge } from './types'
import type { VideoReference } from './videoModes'

// Keep the same ordering as image_generation.go: explicit references, then direct edges.
export function collectImageReferences(node: FlowNode, nodes: FlowNode[], edges: FlowEdge[]): VideoReference[] {
  const refs: VideoReference[] = [], seen = new Set<string>()
  const append = (source: FlowNode, attachments = source.attachments ?? [], own = false) => {
    for (const item of attachments) {
      if (item.kind !== 'img' || seen.has(item.assetId)) continue
      seen.add(item.assetId)
      refs.push({ ...item, own, source: own ? '已添加' : source.title, thumb: assetPreviewUrl(item.assetId), ...(own ? {} : { sourceNodeId: source.id, nodeId: source.id, ...(source.role === 'image' ? { displayName: imageNodeName(source), previousAssetIds: source.imageHistory?.map(version => version.attachment.assetId) ?? [] } : {}) }) })
    }
  }
  append(node, node.image?.references ?? [], true)
  for (const edge of edges) {
    if (edge.to !== node.id || edge.kind === 'version') continue
    const source = nodes.find(item => item.id === edge.from)
    if (!source) continue
    const selected = source.role === 'image' ? imageNodeReference(source) : undefined
    append(source, source.role === 'image' ? selected ? [selected] : [] : source.attachments)
  }
  return refs
}

// Upgrade the previous numeric mentions when their referenced slot still exists.
export function imageReferencePrompt(prompt: string, refs: VideoReference[]) {
  return prompt.replace(/@图片(\d+)(?!\d)/g, (token, value: string) => {
    const ref = refs[Number(value) - 1]
    return ref ? ref.nodeId ? imageNodeToken(ref.nodeId, ref.name) : `{{参考图:${ref.assetId}}}` : token
  })
}

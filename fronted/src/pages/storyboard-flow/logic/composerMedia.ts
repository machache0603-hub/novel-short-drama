import { assetRawUrl } from '../../../api/asset'
import type { FlowNode, FlowEdge, NodeAttachment } from './types'
import type { VideoReference } from './videoModes'
import type { MediaReferenceFilter } from './useVideoReferenceFilter'
import { referenceDisplayItem } from './referenceDisplay'

export function composerMedia(id: string, nodes: FlowNode[], edges: FlowEdge[], images: VideoReference[], filter: MediaReferenceFilter) {
  const own = nodes.find(node => node.id === id)
  const seen = new Set(images.map(item => item.assetId))
  const extras: VideoReference[] = []
  const sources = [own, ...edges.filter(edge => edge.to === id && edge.kind !== 'version').map(edge => nodes.find(node => node.id === edge.from)).filter(node => node?.mediaDisplayOnly)]
  for (const node of sources) for (const item of node?.attachments ?? []) {
    if (seen.has(item.assetId) || (item.kind !== 'audio' && item.kind !== 'video')) continue
    seen.add(item.assetId)
    extras.push({ ...item, own: node?.id === id, ...(node?.id !== id ? { sourceNodeId: node?.id } : {}), source: node?.title ?? '', thumb: assetRawUrl(item.assetId) })
  }
  return { extras, items: [...images, ...extras].filter(item => filter === 'all' || filter === item.kind).map(referenceDisplayItem) }
}
export function composerAttachments(own: NodeAttachment[], extras: VideoReference[]) {
  return [...own, ...extras.filter(item => !own.some(att => att.assetId === item.assetId))]
}

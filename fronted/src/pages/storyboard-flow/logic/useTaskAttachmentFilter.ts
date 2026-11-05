import type { FlowController } from './useStoryboardFlow'
import type { MediaReferenceFilter } from './useVideoReferenceFilter'
import { referenceDisplayItem } from './referenceDisplay'
import { collectVideoReferences } from './videoModes'
export function useTaskAttachmentFilter(flow: FlowController, filter: MediaReferenceFilter) {
  return (flow.inputAttachViews ?? []).filter(item => filter === 'all' || (filter === 'text' ? !['img', 'video', 'audio'].includes(item.kind) : item.kind === filter))
}

export function useTaskConnectedReferences(flow: FlowController, nodeId: string, filter: MediaReferenceFilter) {
  if (filter !== 'all' && filter !== 'img') return []
  return collectVideoReferences(nodeId, flow.nodes ?? [], flow.imageEdges ?? []).filter(item => !item.own).map(referenceDisplayItem)
}

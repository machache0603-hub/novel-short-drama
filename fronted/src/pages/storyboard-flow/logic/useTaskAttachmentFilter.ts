import type { FlowController } from './useStoryboardFlow'
import type { MediaReferenceFilter } from './useVideoReferenceFilter'
export function useTaskAttachmentFilter(flow: FlowController, filter: MediaReferenceFilter) {
  return (flow.inputAttachViews ?? []).filter(item => filter === 'all' || (filter === 'text' ? !['img', 'video', 'audio'].includes(item.kind) : item.kind === filter))
}

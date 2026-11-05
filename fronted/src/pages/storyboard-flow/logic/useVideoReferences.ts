import { composerMedia, composerAttachments } from './composerMedia'
import type { MediaReferenceFilter } from './useVideoReferenceFilter'
import type { FlowController } from './useStoryboardFlow'
import type { NodeView } from './types'
import { currentVideoMode, videoReferenceError, videoReferenceLimits, videoModes } from './videoModes'

export function useVideoReferences(node: NodeView, flow: FlowController, filter: MediaReferenceFilter = 'all') {
  const refs = flow.videoReferencesFor(node.id)
  const media = composerMedia(node.id, flow.nodes, flow.imageEdges, refs, filter)
  const attachments = composerAttachments(node.attachments, media.extras)
  const model = flow.videoModels.find((m) => m.ref === node.modelRef)
  const mode = currentVideoMode(model, node.video)
  const omni = videoModes(model).find(item => item.id === 'omni')
  const canSwitchToReference = mode?.id === 'text' && refs.length > 0 && !!omni && !videoReferenceError(omni, node.video, refs)
  function switchToReference() { flow.setVideoMode(node.id, 'omni') }
  const slots = [
    { key: 'firstFrameAssetId' as const, label: '首帧', id: node.video.firstFrameAssetId ?? '', image: refs.find((r) => r.assetId === node.video.firstFrameAssetId || r.previousAssetIds?.includes(node.video.firstFrameAssetId ?? '')) },
    { key: 'lastFrameAssetId' as const, label: '尾帧', id: node.video.lastFrameAssetId ?? '', image: refs.find((r) => r.assetId === node.video.lastFrameAssetId || r.previousAssetIds?.includes(node.video.lastFrameAssetId ?? '')) },
  ].filter(slot => mode?.id !== 'first' || slot.key === 'firstFrameAssetId')
  function swap() { flow.updateVideoParams(node.id, { firstFrameAssetId: node.video.lastFrameAssetId, lastFrameAssetId: node.video.firstFrameAssetId }) }
  const limits = videoReferenceLimits(flow.videoModels.find(m => m.ref === node.modelRef))
  return { canSwitchToReference, switchToReference, mediaItems: media.items, attachments, limits, refs, slots, swap, mode, referenceError: videoReferenceError(mode, node.video, refs) }
}

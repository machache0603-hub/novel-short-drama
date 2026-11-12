import { composerMedia, composerAttachments } from './composerMedia'
import type { MediaReferenceFilter } from './useVideoReferenceFilter'
import type { FlowController } from './useStoryboardFlow'
import type { NodeView } from './types'
import { currentVideoMode, videoReferenceError, videoReferenceLimits, videoModes } from './videoModes'
import { isCanvasVideoModel, CANVAS_VIDEO_REFERENCE_NOTICE } from './videoExecutionAdapters'
import { canvasVideoMediaError, canvasVideoReferenceHint, canvasVideoReferenceMode } from './canvasVideoReferences'

export function useVideoReferences(node: NodeView, flow: FlowController, filter: MediaReferenceFilter = 'all') {
  const refs = flow.videoReferencesFor(node.id)
  const media = composerMedia(node.id, flow.nodes, flow.imageEdges, refs, filter)
  const attachments = composerAttachments(node.attachments, media.extras)
  const model = flow.videoModels.find((m) => m.ref === node.modelRef)
  const mode = currentVideoMode(model, node.video)
  const canvasProtocol = isCanvasVideoModel(model)
  const mediaAllowed = !canvasProtocol || !!canvasVideoReferenceMode(model)
  const allMedia = [...refs, ...media.extras]
  const omni = videoModes(model).find(item => item.id === 'omni')
  const canSwitchToReference = mode?.id === 'text' && (canvasProtocol ? allMedia.length > 0 && !canvasVideoMediaError(model, omni, allMedia) : refs.length > 0 && !videoReferenceError(omni, node.video, refs)) && !!omni
  function switchToReference() { flow.setVideoMode(node.id, 'omni') }
  const slots = [
    { key: 'firstFrameAssetId' as const, label: '首帧', id: node.video.firstFrameAssetId ?? '', image: refs.find((r) => r.assetId === node.video.firstFrameAssetId || r.previousAssetIds?.includes(node.video.firstFrameAssetId ?? '')) },
    { key: 'lastFrameAssetId' as const, label: '尾帧', id: node.video.lastFrameAssetId ?? '', image: refs.find((r) => r.assetId === node.video.lastFrameAssetId || r.previousAssetIds?.includes(node.video.lastFrameAssetId ?? '')) },
  ].filter(slot => mode?.id !== 'first' || slot.key === 'firstFrameAssetId')
  function swap() { flow.updateVideoParams(node.id, { firstFrameAssetId: node.video.lastFrameAssetId, lastFrameAssetId: node.video.firstFrameAssetId }) }
  const limits = videoReferenceLimits(flow.videoModels.find(m => m.ref === node.modelRef))
  return { canSwitchToReference, switchToReference, mediaAllowed, mediaItems: media.items, attachments, limits, refs, slots, swap, mode,
    mediaNotice: !mediaAllowed ? CANVAS_VIDEO_REFERENCE_NOTICE : '',
    uploadHint: canvasProtocol ? canvasVideoReferenceHint(model) : undefined,
    uploadAccept: canvasProtocol ? 'image/jpeg,image/png,image/webp,video/mp4' : 'image/*,video/mp4,video/quicktime,audio/mpeg,audio/wav',
    videoAccept: canvasProtocol ? 'video/mp4' : 'video/mp4,video/quicktime',
    mediaHint: canvasProtocol ? '参考视频仅支持 MP4，单段最多 100MB；不支持音频参考。' : '视频每段 2～15 秒；2.0 视频、音频各总计 ≤15 秒',
    referenceError: canvasProtocol ? canvasVideoMediaError(model, mode, allMedia) || videoReferenceError(mode, node.video, refs) : videoReferenceError(mode, node.video, refs),
  }
}

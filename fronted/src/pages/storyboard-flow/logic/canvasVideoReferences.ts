import type { ApiVideoMode, ApiVideoModel } from '../../../api/workflow'
import type { NodeAttachment } from './types'
import { CANVAS_VIDEO_REFERENCE_NOTICE, isCanvasVideoModel } from './videoExecutionAdapters'

export const CANVAS_IMAGE_BYTES = 20 * 1024 * 1024
export const CANVAS_VIDEO_BYTES = 100 * 1024 * 1024
const imageMimes = ['image/jpeg', 'image/png', 'image/webp']

// Only the connected client's advertised mode enables references. Older clients
// retain text mode until their next capability handshake after an update.
export function canvasVideoReferenceMode(model?: ApiVideoModel) {
  return isCanvasVideoModel(model) ? model?.modes?.find(mode => mode.id === 'omni' && (mode.imageMax > 0 || (mode.videoMax ?? 0) > 0)) : undefined
}

export function canvasVideoReferenceHint(model?: ApiVideoModel) {
  const mode = canvasVideoReferenceMode(model)
  return mode
    ? `全能参考最多 ${mode.imageMax} 张图片（JPG / PNG / WebP，单张 ≤20MB）和 ${mode.videoMax ?? 0} 段视频（MP4，单段 ≤100MB），合计最多 ${mode.totalMediaMax ?? mode.imageMax + (mode.videoMax ?? 0)} 个素材。不支持音频参考。素材由本机客户端上传至豆包。`
    : CANVAS_VIDEO_REFERENCE_NOTICE
}

export function canvasVideoMediaError(model: ApiVideoModel | undefined, mode: ApiVideoMode | undefined, items: NodeAttachment[], checkMode = true) {
  if (!isCanvasVideoModel(model)) return ''
  const media = [...new Map(items.filter(item => ['img', 'video', 'audio'].includes(item.kind)).map(item => [item.assetId, item])).values()]
  if (!media.length) return ''
  const capability = canvasVideoReferenceMode(model)
  if (!capability) return CANVAS_VIDEO_REFERENCE_NOTICE
  if (media.some(item => item.kind === 'audio')) return '画布协议当前不支持音频参考，请移除音频素材。'
  const images = media.filter(item => item.kind === 'img'), videos = media.filter(item => item.kind === 'video')
  if (images.some(item => item.mime && !imageMimes.includes(item.mime.toLowerCase()))) return '画布协议参考图仅支持 JPG、PNG、WebP。'
  if (images.some(item => (item.size ?? 0) > CANVAS_IMAGE_BYTES)) return '画布协议单张参考图最多 20MB。'
  if (videos.some(item => item.mime && item.mime.toLowerCase() !== 'video/mp4')) return '画布协议参考视频仅支持 MP4。'
  if (videos.some(item => (item.size ?? 0) > CANVAS_VIDEO_BYTES)) return '画布协议单段参考视频最多 100MB。'
  if (images.length > capability.imageMax) return `画布协议最多支持 ${capability.imageMax} 张参考图。`
  if (videos.length > (capability.videoMax ?? 0)) return `画布协议最多支持 ${capability.videoMax ?? 0} 段参考视频。`
  if (capability.totalMediaMax && media.length > capability.totalMediaMax) return `画布协议参考素材合计最多 ${capability.totalMediaMax} 个。`
  if (checkMode && mode?.id !== 'omni') return '已添加参考素材，请切换到全能参考。'
  return ''
}

export function canvasVideoFileError(model: ApiVideoModel | undefined, files: File[], existing: NodeAttachment[] = []) {
  return canvasVideoMediaError(model, canvasVideoReferenceMode(model), [...existing, ...files.map((file, index) => ({
    assetId: `upload:${index}`, name: file.name, mime: file.type, size: file.size,
    kind: file.type.startsWith('image/') || /\.(?:jpe?g|png|webp|gif)$/i.test(file.name) ? 'img'
      : file.type.startsWith('video/') || /\.(?:mp4|mov|webm)$/i.test(file.name) ? 'video'
      : file.type.startsWith('audio/') || /\.(?:mp3|wav|m4a|aac|ogg)$/i.test(file.name) ? 'audio' : 'doc',
  }))])
}

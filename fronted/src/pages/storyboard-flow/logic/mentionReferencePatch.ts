import type { ApiImageReferenceLimits, ApiVideoModel } from '../../../api/workflow'
import type { FlowEdge, FlowNode, NodeAttachment } from './types'
import { collectImageReferences } from './imageReferences'
import { imageReferenceError } from './imageTask'
import { imageReferenceLimits } from './imageReferenceLimits'
import { collectVideoReferences, videoReferenceLimits, videoModes } from './videoModes'
import { canvasVideoMediaError, canvasVideoReferenceMode } from './canvasVideoReferences'

export function mentionReferencePatch(node: FlowNode, nodes: FlowNode[], edges: FlowEdge[], items: NodeAttachment[], model?: ApiVideoModel, imageMax: number | ApiImageReferenceLimits = 14): Partial<FlowNode> {
  if (!items.length || items.some(item => item.kind !== 'img')) throw new Error('请选择图片参考素材。')
  const imageTask = node.role === 'image'
  const existing = imageTask ? collectImageReferences(node, nodes, edges) : collectVideoReferences(node.id, nodes, edges)
  const seen = new Set(existing.map(item => item.assetId))
  const fresh = items.filter(item => {
    if (seen.has(item.assetId)) return false
    seen.add(item.assetId)
    return true
  })
  if (!fresh.length) return {}
  const all = [...existing, ...fresh]
  if (imageTask) {
    const limits = typeof imageMax === 'number' ? { ...imageReferenceLimits(), maxReferences: imageMax } : imageMax
    const error = imageReferenceError(all, limits)
    if (error) throw new Error(error)
    return { image: { ...node.image, references: [...node.image?.references ?? [], ...fresh] } }
  }
  const limits = videoReferenceLimits(model)
  const canvasError = canvasVideoMediaError(model, canvasVideoReferenceMode(model), all)
  if (canvasError) throw new Error(canvasError)
  const modes = videoModes(model)
  const count = modes.length ? Math.min(limits.count, Math.max(...modes.map(mode => mode.imageMax))) : limits.count
  if (all.length > count) throw new Error(`当前模型最多支持 ${count} 张参考图。`)
  if (all.some(item => (item.size ?? 0) > limits.bytes)) throw new Error(`单张图片最多 ${limits.bytes / 1024 / 1024}MB。`)
  if (model?.protocol === 'doubao-browser' && all.reduce((total, item) => total + (item.size ?? 0), 0) > 200 * 1024 * 1024) throw new Error('参考图合计最多 200MB。')
  if (fresh.some(item => item.mime && !['image/jpeg', 'image/png', 'image/webp'].includes(item.mime.toLowerCase()))) throw new Error('参考图仅支持 JPG、PNG、WebP。')
  return { attachments: [...node.attachments ?? [], ...fresh] }
}

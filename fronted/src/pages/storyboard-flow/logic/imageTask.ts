import type { FlowNode, NodeAttachment } from './types'
import type { ApiImageReferenceLimits, ApiImageVersion } from '../../../api/workflow'
import { repairImageSelection } from './imageSelectionRepair'
import { imageReferenceLimits } from './imageReferenceLimits'

export function imageVersions(node: FlowNode): ApiImageVersion[] {
  if (node.imageHistory?.length) return node.imageHistory
  const current = node.attachments?.find(item => item.kind === 'img')
  return current ? [{ id: `legacy-${current.assetId}`, attachment: current, createdAt: '', source: 'upload' }] : []
}
export function currentImage(node: FlowNode) {
  const history = imageVersions(node)
  if (node.imageCurrentId) return history.find(item => item.id === node.imageCurrentId)
  const displayedAssetId = node.attachments?.find(item => item.kind === 'img')?.assetId
  const displayed = history.filter(item => item.attachment.assetId === displayedAssetId)
  // 旧单图可直接兼容；多版缺少明确采用项时不猜第一版。
  return displayed.length === 1 ? displayed[0] : history.length === 1 ? history[0] : undefined
}
export function adoptImage(node: FlowNode, id: string): Partial<FlowNode> {
  const history = imageVersions(node), version = history.find(item => item.id === id)
  return version ? { imageHistory: history, imageCurrentId: id, attachments: [{ ...version.attachment }] } : {}
}
// Polling may finish after a user has selected an older image. Only a newly
// received result may become current; an already-known generation must not
// undo that selection when its editor is reopened or a request arrives late.
export function generatedImagePatch(node: FlowNode, result: Pick<FlowNode, 'imageHistory' | 'imageCurrentId' | 'imageGeneration'>): Partial<FlowNode> | undefined {
  if (node.role !== 'image' || !result.imageHistory?.length) return
  const known = new Set(imageVersions(node).map(version => version.id))
  if (result.imageGeneration && node.imageGeneration && result.imageGeneration.id !== node.imageGeneration.id) return
  if (result.imageHistory.every(version => known.has(version.id))) return repairImageSelection(node, { ...node, ...result })
  const imageHistory = [...new Map([...imageVersions(node), ...result.imageHistory].map(version => [version.id, version])).values()]
  const incoming = result.imageHistory.find(version => version.id === result.imageCurrentId)
  const selected = incoming && !known.has(incoming.id) ? incoming : currentImage(node) ?? incoming
  return { imageHistory, ...(selected ? { imageCurrentId: selected.id, attachments: [{ ...selected.attachment }] } : {}) }
}
export function appendImage(node: FlowNode, attachment: NodeAttachment, source: 'upload' | 'asset', id: string, createdAt: string): Partial<FlowNode> {
  const history = imageVersions(node)
  const version: ApiImageVersion = { id, attachment: { ...attachment }, createdAt, source }
  const useUploadName = !history.length && node.titleSource !== 'user' && (!node.title.trim() || node.titleSource === 'auto' && /^(?:图片块?|图片 \d+)$/u.test(node.title.trim()))
  return { imageHistory: [...history, version], imageCurrentId: id, attachments: [{ ...attachment }], title: useUploadName ? attachment.name : node.title, ...(useUploadName ? { titleSource: 'user' } : {}) }
}
export function imageFileError(files: File[], single = true, limits?: ApiImageReferenceLimits) {
  if (!files.length) return '请选择图片。'
  if (single && files.length !== 1) return '一个图片块每次只能放一张图片，请逐张添加以保留历史。'
  if (files.some(file => !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || !file.size)) return '请选择 PNG、JPEG、WebP 或 GIF 图片。'
  const sizeError = imageReferenceSizeError(files, limits)
  if (sizeError) return sizeError
  return ''
}

export function imageReferenceSizeError(items: { size?: number }[], limits = imageReferenceLimits()) {
  if (items.some(item => (item.size ?? 0) >= limits.maxImageBytes)) return `单张参考图须小于 ${limits.maxImageBytes / 1024 / 1024}MB。`
  if (items.reduce((total, item) => total + (item.size ?? 0), 0) >= limits.maxTotalBytes) return `参考图合计须小于 ${limits.maxTotalBytes / 1024 / 1024}MB（含已添加和连线图片）。`
  return ''
}

export function imageReferenceError(items: { size?: number }[], limits = imageReferenceLimits()) {
  return imageReferenceSizeError(items, limits) || (items.length > limits.maxReferences ? `当前模型最多支持 ${limits.maxReferences} 张参考图。` : '')
}

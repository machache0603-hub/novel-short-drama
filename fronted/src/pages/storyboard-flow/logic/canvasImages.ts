import { appendImage } from './imageTask'
import type { FlowNode, NodeAttachment } from './types'

export function canvasImageNodes(items: NodeAttachment[], position: { worldX: number; worldY: number }, nextId: () => string, createdAt: string, positions?: ReadonlyMap<string, { x: number; y: number }>): FlowNode[] {
  return items.map((attachment, index) => {
    const moved = positions?.get(attachment.assetId)
    const node: FlowNode = {
      id: nextId(), title: attachment.name, titleSource: 'user', role: attachment.kind === 'img' ? 'image' : 'input', imageDisplayOnly: attachment.kind === 'img', mediaDisplayOnly: attachment.kind !== 'img', icon: attachment.kind === 'video' ? 'shot' : attachment.kind === 'audio' ? 'audio' : 'image', io: attachment.kind !== 'img',
      x: moved?.x ?? position.worldX + (index % 3) * 320, y: moved?.y ?? position.worldY + Math.floor(index / 3) * 260,
      model: '', instructions: '', instr: '', input: '', reads: [], writes: [],
    }
    return attachment.kind === 'img' ? { ...node, ...appendImage(node, attachment, 'upload', nextId(), createdAt) } : { ...node, attachments: [{ ...attachment }] }
  })
}

export const CANVAS_MEDIA_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/flac,audio/aac,.mp4,.webm,.mov,.mp3,.wav,.ogg,.m4a,.flac,.aac'

export function canvasMediaError(files: File[]) {
  if (!files.length) return '请选择图片、视频或音频文件。'
  if (files.reduce((total, file) => total + file.size, 0) > 250 * 1024 * 1024) return '单次上传总大小最多 250MB，请分批拖入。'
  for (const file of files) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    const kind = /^(png|jpe?g|webp|gif)$/.test(ext) ? 'image' : /^(mp4|webm|mov)$/.test(ext) ? 'video' : /^(mp3|wav|ogg|m4a|flac|aac)$/.test(ext) ? 'audio' : ''
    if (!kind || !file.size) return `不支持「${file.name}」，请选择图片、MP4/WebM/MOV 视频或 MP3/WAV/OGG/M4A/FLAC/AAC 音频。`
    const limit = kind === 'image' ? 50 : kind === 'video' ? 200 : 15
    if (kind === 'image' ? file.size >= limit * 1024 * 1024 : file.size > limit * 1024 * 1024) return `「${file.name}」超过 ${limit}MB 上传限制。`
  }
  return ''
}

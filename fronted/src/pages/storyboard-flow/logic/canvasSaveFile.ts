export interface CanvasSaveTarget { assetId: string; name: string; mime?: string; kind?: string }
export type CanvasDownloadBusy = (assetId?: string) => boolean
export type CanvasSaveHandler = (target: CanvasSaveTarget) => void

// 下载时采用当前任务标题，保留资产与历史记录中的原文件名。
export function taskMediaSaveTarget(target: CanvasSaveTarget, node?: { role?: string; title: string; imageDisplayOnly?: boolean; mediaDisplayOnly?: boolean }) {
  const video = node?.role === 'video' || (node?.mediaDisplayOnly && (target.kind === 'video' || target.mime?.startsWith('video/')))
  if (!node?.title.trim() || (!video && (node.role !== 'image' || node.imageDisplayOnly))) return target
  return { ...target, name: saveFileName(target, node.title) }
}

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg',
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm',
  'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/wav': '.wav', 'audio/x-wav': '.wav',
  'audio/aac': '.aac', 'audio/flac': '.flac', 'audio/ogg': '.ogg', 'text/plain': '.txt', 'application/pdf': '.pdf',
}

export function saveFileName(target: CanvasSaveTarget, proposed = target.name) {
  const originalExtension = target.name.match(/\.[a-z0-9]{1,16}$/i)?.[0]
  const extension = originalExtension || MIME_EXTENSIONS[target.mime?.toLowerCase() ?? ''] || ({ image: '.png', img: '.png', video: '.mp4', audio: '.mp3', doc: '.txt' }[target.kind ?? '']) || '.bin'
  // Path separators/control characters are filename text, never a directory.
  const clean = [...proposed].map(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? '_' : char).join('')
  let name = [...clean.replace(/[<>:"/\\|?*]/g, '_').trim().replace(/[ .]+$/, '')].slice(0, 160).join('') || '素材'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`
  if (!name.toLowerCase().endsWith(extension.toLowerCase())) name += extension
  return name
}

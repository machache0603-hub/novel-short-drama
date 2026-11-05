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

export function savePickerOptions(target: CanvasSaveTarget) {
  const name = saveFileName(target), extension = name.match(/\.[a-z0-9]{1,16}$/i)?.[0]
  const mime = target.mime?.split(';')[0].trim()
  return { id: 'canvas-media', suggestedName: name,
    ...(extension && mime && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mime) ? { types: [{ description: '素材文件', accept: { [mime]: [extension] } }] } : {}),
  }
}

// No bytes are committed until close; a read/write failure aborts the temporary
// stream instead of replacing an existing file with a partial download.
export async function writeAssetStream(response: Response, handle: FileSystemFileHandle, signal: AbortSignal) {
  if (!response.ok || !response.body) throw new Error('文件内容不可读取')
  let writable: FileSystemWritableFileStream | undefined
  try {
    signal.throwIfAborted()
    writable = await handle.createWritable()
    signal.throwIfAborted()
    let size = 0
    const length = response.headers.get('content-length'), encoding = response.headers.get('content-encoding')
    const expectedSize = length && /^\d+$/.test(length) && (!encoding || encoding === 'identity') ? Number(length) : undefined
    const checked = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) { size += chunk.byteLength; controller.enqueue(chunk) },
      flush() { if (!size) throw new Error('文件内容为空，请重试'); if (expectedSize !== undefined && Number.isSafeInteger(expectedSize) && size !== expectedSize) throw new Error('文件下载不完整，请重试') },
    }))
    // Keep commit separate: pipeTo may otherwise queue close while the final
    // write is still pending, making a late user cancellation unable to abort.
    await checked.pipeTo(writable, { signal, preventClose: true })
    signal.throwIfAborted()
    await writable.close()
  } catch (error) {
    await writable?.abort(error).catch(() => undefined)
    await response.body.cancel().catch(() => undefined)
    throw error
  }
}

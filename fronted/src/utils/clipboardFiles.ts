// PNG 剪贴板表示不携带文件名，也可能由浏览器转码。本站复制时另外保存原文件，
// 粘贴优先读取这份自包含资料；不依赖页面缓存，不下载粘贴 HTML 中的外部地址。
export type FileClipboardData = Pick<DataTransfer, 'items' | 'files'> & Partial<Pick<DataTransfer, 'getData'>>

const MAX_CLIPBOARD_HTML = 256 * 1024 * 1024

export function clipboardFilesFromHtml(html: string): File[] {
  if (!html || html.length > MAX_CLIPBOARD_HTML || typeof document === 'undefined') return []
  // template 的内容保持惰性，不执行脚本，也不加载富文本中夹带的远程资源。
  const template = document.createElement('template')
  template.innerHTML = html
  const files: File[] = []
  for (const element of template.content.querySelectorAll('[data-mojian-file="1"][data-filename]')) {
    const name = element.getAttribute('data-filename') || ''
    if (!name.trim() || name === '.' || name === '..' || /[\\/]/.test(name) || Array.from(name).some((char) => char.charCodeAt(0) < 32)) continue
    const data = element.getAttribute('src') || element.getAttribute('href') || ''
    const match = /^data:((?:image|audio|video)\/[a-z0-9.+-]+);base64,([a-z0-9+/]*={0,2})$/i.exec(data)
    if (!match) continue
    try {
      const binary = atob(match[2])
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
      files.push(new File([bytes], name, { type: match[1] }))
    } catch {
      // 不完整或损坏的资料交给原生文件回落，普通文本粘贴保持原有行为。
    }
  }
  return files
}

export function namedClipboardFile(blob: Blob, index: number, clipboardType = blob.type): File {
  if (blob instanceof File && blob.name.trim()) return blob
  const mime = clipboardType.replace(/^web /, '') || blob.type || 'application/octet-stream'
  const extension = ({ 'image/jpeg': 'jpg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/quicktime': 'mov' } as Record<string, string>)[mime]
    || mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin'
  const label = mime.startsWith('image/') ? '图片' : '文件'
  return new File([blob], `粘贴${label}-${Date.now()}-${index + 1}.${extension}`, {
    type: mime,
    lastModified: blob instanceof File ? blob.lastModified : Date.now(),
  })
}

export function clipboardFiles(data: FileClipboardData): File[] {
  const originals = clipboardFilesFromHtml(data.getData?.('text/html') || '')
  if (originals.length) return originals
  const items = Array.from(data.items ?? []).filter((item) => item.kind === 'file').flatMap((item) => {
    const file = item.getAsFile()
    return file ? [file] : []
  })
  return (items.length ? items : Array.from(data.files ?? [])).map((file, index) => namedClipboardFile(file, index))
}

export async function readClipboardFiles(items: readonly ClipboardItem[]): Promise<File[]> {
  const files: File[] = []
  for (const item of items) {
    if (item.types.includes('text/html')) {
      const originals = clipboardFilesFromHtml(await (await item.getType('text/html')).text())
      if (originals.length) {
        files.push(...originals)
        continue
      }
    }
    const type = item.types.find((type) => /^(web )?(image|audio|video)\//.test(type))
    if (type) files.push(namedClipboardFile(await item.getType(type), files.length, type))
  }
  return files
}

// 系统剪贴板封装:文本在非安全 HTTP 环境下回落到 execCommand;
// 图片提供通用 PNG 预览，同时用富文本携带原文件名、MIME 与字节供本站还原。

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 局域网 HTTP 等环境会拒绝 Async Clipboard,继续走文本回落。
    }
  }
  const input = document.createElement('textarea')
  input.value = text
  input.readOnly = true
  input.style.position = 'fixed'
  input.style.left = '-9999px'
  input.style.opacity = '0'
  document.body.appendChild(input)
  input.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    input.remove()
  }
}

export async function copyMediaToSystemClipboard(url: string, mime: string, name: string): Promise<boolean> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false
  try {
    const response = await fetch(url)
    if (!response.ok) return false
    const downloaded = await response.blob()
    const original = downloaded.type ? downloaded : new Blob([downloaded], { type: mime })
    const dataUrl = await blobDataUrl(original)
    const exactName = escapeHtml(name)
    const mediaHtml = (original.type || mime).startsWith('image/')
      ? `<img data-mojian-file="1" data-filename="${exactName}" src="${dataUrl}" alt="${exactName}" title="${exactName}" />`
      : `<a data-mojian-file="1" data-filename="${exactName}" href="${dataUrl}" download="${exactName}">${exactName}</a>`
    const representations = {
      'text/html': new Blob([mediaHtml], { type: 'text/html' }),
      'text/plain': new Blob([name], { type: 'text/plain' }),
    }
    let blob = original
    let outputMime = blob.type || mime || 'application/octet-stream'
    if (outputMime.startsWith('image/')) {
      if (outputMime !== 'image/png') blob = await toPngBlob(blob)
      outputMime = 'image/png'
    }
    const clipboardType = ClipboardItem as unknown as { supports?: (type: string) => boolean }
    // Chromium 可用「web MIME」写入音频等自定义二进制格式。先尝试原生 MIME，
    // 不支持或写入失败时再试自定义格式；粘回本站会去掉 web 前缀还原真实 MIME。
    const candidates = outputMime.startsWith('image/') ? [outputMime, ''] : [outputMime, `web ${outputMime}`, '']
    for (const candidate of candidates) {
      if (candidate && clipboardType.supports && !clipboardType.supports(candidate)) continue
      try {
        await navigator.clipboard.write([new ClipboardItem(candidate ? { ...representations, [candidate]: blob } : representations)])
        return true
      } catch {
        // 某些浏览器 supports 返回 true 但实际写入仍会失败，继续尝试下一种格式。
      }
    }
    return false
  } catch {
    return false
  }
}

export function copyImageToSystemClipboard(url: string, name: string): Promise<boolean> {
  return copyMediaToSystemClipboard(url, 'image/png', name)
}

export interface CharacterCardClipboardMedia {
  name: string
  kind: 'img' | 'audio' | 'video' | 'doc'
  url: string
  note: string
  isPrimary: boolean
}

export interface CharacterCardClipboardEntry {
  kindLabel: string
  name: string
  aliases: string[]
  description: string
  relations: string[]
  media: CharacterCardClipboardMedia[]
}

export interface CharacterCardsClipboardResult {
  ok: boolean
  rich: boolean
  imageCount: number
  failedImageCount: number
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function mediaKindLabel(kind: CharacterCardClipboardMedia['kind']): string {
  if (kind === 'img') return '图片'
  if (kind === 'audio') return '音频'
  if (kind === 'video') return '视频'
  return '文件'
}

function characterCardsPlainText(cards: CharacterCardClipboardEntry[]): string {
  return cards.map((card) => {
    const lines = [
      `【${card.kindLabel}】${card.name}`,
      `别名：${card.aliases.join('、') || '无'}`,
      `描述：${card.description || '无'}`,
    ]
    if (card.relations.length > 0) lines.push('关系：', ...card.relations.map((relation) => `- ${relation}`))
    if (card.media.length > 0) {
      lines.push(
        '媒体资料：',
        ...card.media.map((media) => (
          `- ${media.isPrimary ? '★ ' : ''}${media.name}（${mediaKindLabel(media.kind)}${media.note ? `；${media.note}` : ''}）`
        )),
      )
    }
    return lines.join('\n')
  }).join('\n\n')
}

async function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

async function loadClipboardImages(
  media: CharacterCardClipboardMedia[],
): Promise<Map<CharacterCardClipboardMedia, string>> {
  const images = media.filter((item) => item.kind === 'img' && item.url)
  const loaded = new Map<CharacterCardClipboardMedia, string>()
  let cursor = 0
  const worker = async () => {
    while (cursor < images.length) {
      const item = images[cursor++]
      try {
        const response = await fetch(item.url)
        if (!response.ok) continue
        loaded.set(item, await blobDataUrl(await response.blob()))
      } catch {
        // 单张图片读取失败不影响其他角色资料进入剪贴板，调用方会显示失败数量。
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, images.length) }, () => worker()))
  return loaded
}

function characterCardsHtml(
  cards: CharacterCardClipboardEntry[],
  loadedImages: Map<CharacterCardClipboardMedia, string>,
): string {
  const sections = cards.map((card) => {
    const relations = card.relations.length > 0
      ? `<h4>关系</h4><ul>${card.relations.map((relation) => `<li>${escapeHtml(relation)}</li>`).join('')}</ul>`
      : ''
    const media = card.media.length > 0
      ? `<h4>媒体资料</h4><div>${card.media.map((item) => {
          const exactName = escapeHtml(item.name)
          const dataUrl = loadedImages.get(item)
          const preview = dataUrl
            ? `<img data-mojian-file="1" src="${dataUrl}" alt="${exactName}" title="${exactName}" data-filename="${exactName}" style="display:block;max-width:320px;max-height:320px;object-fit:contain" />`
            : ''
          return `<figure data-filename="${exactName}" style="margin:12px 0">${preview}<figcaption>${item.isPrimary ? '★ ' : ''}${exactName}（${mediaKindLabel(item.kind)}${item.note ? `；${escapeHtml(item.note)}` : ''}）</figcaption></figure>`
        }).join('')}</div>`
      : ''
    return `<section style="margin:0 0 24px"><h2>【${escapeHtml(card.kindLabel)}】${escapeHtml(card.name)}</h2><p><b>别名：</b>${escapeHtml(card.aliases.join('、') || '无')}</p><p><b>描述：</b>${escapeHtml(card.description || '无')}</p>${relations}${media}</section>`
  }).join('')
  return `<article>${sections}</article>`
}

// 批量复制角色卡：纯文本保存完整资料与原始媒体名；支持富文本剪贴板时再嵌入全部图片。
// 图片直接使用原 MIME 的 data URL，不转码、不重命名；复制过程限制为 4 路并发，避免大量媒体卡死页面。
export async function copyCharacterCardsToClipboard(
  cards: CharacterCardClipboardEntry[],
): Promise<CharacterCardsClipboardResult> {
  const plain = characterCardsPlainText(cards)
  const imageCount = cards.flatMap((card) => card.media).filter((item) => item.kind === 'img' && item.url).length
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return { ok: await copyTextToClipboard(plain), rich: false, imageCount: 0, failedImageCount: imageCount }
  }

  const allMedia = cards.flatMap((card) => card.media)
  const loadedImages = await loadClipboardImages(allMedia)
  const html = characterCardsHtml(cards, loadedImages)
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': new Blob([plain], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      }),
    ])
    return {
      ok: true,
      rich: true,
      imageCount: loadedImages.size,
      failedImageCount: Math.max(0, imageCount - loadedImages.size),
    }
  } catch {
    return {
      ok: await copyTextToClipboard(plain),
      rich: false,
      imageCount: 0,
      failedImageCount: imageCount,
    }
  }
}

async function toPngBlob(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise((resolve, reject) => {
    canvas.toBlob((next) => (next ? resolve(next) : reject(new Error('图片转码失败'))), 'image/png')
  })
}

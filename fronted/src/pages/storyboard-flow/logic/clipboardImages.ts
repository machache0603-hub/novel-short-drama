import { chipHtml, placeCaretAtEnd, refHtmlToText } from './refInput'
import type { AttachRefMeta } from './refInput'
import { clipboardFiles } from '../../../utils/clipboardFiles'
import type { FileClipboardData } from '../../../utils/clipboardFiles'

// 有些浏览器仅在 items 中暴露截图；择一读取，避免同一图片上传两次。
export function clipboardImageFiles(data: FileClipboardData): File[] {
  return clipboardFiles(data).filter((file) => file.type.startsWith('image/'))
}

export type ImagePasteSelection =
  | { kind: 'rich'; range: Range }
  | { kind: 'text'; value: string; start: number; end: number }

export function captureImagePasteSelection(editor: HTMLElement): ImagePasteSelection | null {
  if (editor instanceof HTMLTextAreaElement) return { kind: 'text', value: editor.value, start: editor.selectionStart, end: editor.selectionEnd }
  if (!editor.isContentEditable) return null
  const selection = window.getSelection()
  if (!selection?.rangeCount || !editor.contains(selection.getRangeAt(0).commonAncestorContainer)) placeCaretAtEnd(editor)
  return selection?.rangeCount ? { kind: 'rich', range: selection.getRangeAt(0).cloneRange() } : null
}

// 异步上传结束后只改原编辑器；不抢走焦点、不覆盖等待期间继续输入的文字。
export function insertPastedImageRefs(editor: HTMLElement, bookmark: ImagePasteSelection, refs: AttachRefMeta[]): string | null {
  if (!editor.isConnected || !refs.length) return null
  if (bookmark.kind === 'text') {
    if (!(editor instanceof HTMLTextAreaElement) || editor.readOnly || editor.disabled) return null
    const unchanged = editor.value === bookmark.value
    const start = unchanged ? bookmark.start : editor.selectionStart
    const end = unchanged ? bookmark.end : start
    editor.setRangeText(refs.map((ref) => ref.token || `{{附件:${ref.name}}}`).join(' ') + ' ', start, end, 'end')
    return editor.value
  }
  const range = bookmark.range
  if (!editor.isContentEditable || !editor.contains(range.commonAncestorContainer)) return null
  const selection = window.getSelection()
  const current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
  const sameCaret = current && current.startContainer === range.startContainer && current.startOffset === range.startOffset && current.endContainer === range.endContainer && current.endOffset === range.endOffset
  const html = refs.map((ref) => chipHtml(ref.name, ref) + '&nbsp;').join('')
  editor.dataset.insertingImage = 'true'
  try {
    if (document.activeElement === editor && selection) {
      selection.removeAllRanges()
      selection.addRange(range)
      document.execCommand('insertHTML', false, html + '<span data-image-paste-caret></span>')
      const marker = editor.querySelector('[data-image-paste-caret]')
      if (marker) {
        const after = document.createRange()
        after.setStartBefore(marker)
        after.collapse(true)
        marker.remove()
        selection.removeAllRanges()
        selection.addRange(!sameCaret && current && editor.contains(current.commonAncestorContainer) ? current : after)
      }
    } else {
      range.deleteContents()
      range.insertNode(range.createContextualFragment(html))
    }
    return refHtmlToText(editor)
  } finally { delete editor.dataset.insertingImage }
}

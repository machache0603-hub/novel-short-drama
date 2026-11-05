import { useRef, useState } from 'react'
import type { ClipboardEvent } from 'react'
import { assetPreviewUrl } from '../../../api/asset'
import { captureImagePasteSelection, clipboardImageFiles, insertPastedImageRefs } from './clipboardImages'
import { useStableEvent } from './useStableEvent'
import type { NodeAttachment, NodeView } from './types'

export type UploadTaskImages = (id: string, files: File[]) => Promise<NodeAttachment[]>

export function useTaskImagePaste(node: Pick<NodeView, 'id' | 'inputReadOnly' | 'inputLoading' | 'role'> | null, onUpload: UploadTaskImages, onInserted: (id: string, value: string) => void, onTextPaste?: (event: ClipboardEvent<HTMLElement>) => void) {
  const pending = useRef(false)
  const [pastingImages, setPastingImages] = useState(false)
  const [pasteError, setPasteError] = useState('')
  const acceptResult = useStableEvent((id: string, editor: HTMLElement) => !!node && node.id === id && !node.inputReadOnly && !node.inputLoading && editor.isConnected)
  const commit = useStableEvent(onInserted)
  async function pasteImages(editor: HTMLElement, files: File[]) {
    if (!node || node.inputLoading) return
    if (pending.current) { setPasteError('图片正在上传，请稍候再粘贴。'); return }
    pending.current = true
    setPastingImages(true)
    setPasteError('')
    const id = node.id
    const bookmark = node.inputReadOnly ? null : captureImagePasteSelection(editor)
    // 上传导致附件重渲染时保留 DOM，让克隆的 Range 跟随继续输入的文字移动。
    editor.dataset.imagePasting = 'true'
    try {
      const attachments = await onUpload(id, files)
      setPasteError('')
      if (bookmark && acceptResult(id, editor)) {
        const text = insertPastedImageRefs(editor, bookmark, attachments.map((item) => ({ name: item.name, kind: 'img', thumb: assetPreviewUrl(item.assetId), token: (node.role === 'video' || node.role === 'image') ? `{{参考图:${item.assetId}}}` : undefined })))
        if (text !== null) commit(id, text)
      }
    } catch (error) { setPasteError(error instanceof Error ? error.message : '图片粘贴失败，请重试。') }
    finally { delete editor.dataset.imagePasting; pending.current = false; setPastingImages(false) }
  }
  function onPaste(event: ClipboardEvent<HTMLElement>) {
    const files = clipboardImageFiles(event.clipboardData)
    if (!files.length) { if (!node?.inputReadOnly) onTextPaste?.(event); return }
    event.preventDefault()
    event.stopPropagation()
    void pasteImages(event.currentTarget, files)
  }
  return { onPaste, pastingImages, pasteError }
}

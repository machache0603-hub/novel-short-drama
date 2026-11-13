import { useCallback, useRef, type MouseEvent, type SyntheticEvent } from 'react'
import { imageNodeSize } from './graph'
import { usePointerDrag } from '../../../hooks/usePointerDrag'
import { useFrameQueue } from './useFrameQueue'
import type { CanvasUploadDrag, CanvasUploadPreview } from './useCanvasUploads'

export function useCanvasUploadCard(upload: CanvasUploadPreview, drag?: CanvasUploadDrag) {
  const cardEl = useRef<HTMLDivElement | null>(null)
  const { trackDrag, cancelDrag } = usePointerDrag()
  const { enqueue, flush } = useFrameQueue()
  const setCardEl = useCallback((el: HTMLDivElement | null) => {
    cardEl.current = el
    if (el) el.style.transform = `translate(${upload.x}px, ${upload.y}px)`
  }, [upload.x, upload.y])
  function onMouseDown(event: MouseEvent<HTMLDivElement>) {
    event.stopPropagation()
    if (event.button !== 0 || !drag || (event.target as HTMLElement).closest('button, input, textarea, a')) return
    event.preventDefault()
    cancelDrag()
    const start = drag.begin(upload.id), card = cardEl.current
    if (!start || !card) return
    const controller = drag, origin = start, element = card
    const anchor = controller.point(event.clientX, event.clientY)
    let finished = false
    card.dataset.dragging = 'true'
    function paint(position: { x: number; y: number }) {
      controller.move(upload.id, position)
      enqueue('upload-position', () => { element.style.transform = `translate(${position.x}px, ${position.y}px)` })
    }
    function move(event: globalThis.MouseEvent) {
      const point = controller.point(event.clientX, event.clientY)
      paint({ x: origin.x + point.x - anchor.x, y: origin.y + point.y - anchor.y })
    }
    function finish(cancelled: boolean, event?: globalThis.MouseEvent) {
      if (finished) return
      finished = true
      if (cancelled) paint(origin)
      else if (event) move(event)
      flush()
      delete element.dataset.dragging
      controller.end(upload.id)
    }
    trackDrag(move, event => finish(false, event), () => finish(true))
  }
  function onImageLoad(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget
    const size = imageNodeSize({ width: image.naturalWidth, height: image.naturalHeight })
    image.parentElement?.style.setProperty('--upload-preview-height', `${size.height}px`)
  }
  function stopPointer(event: MouseEvent) { event.stopPropagation() }
  function stopContextMenu(event: MouseEvent) { event.preventDefault(); event.stopPropagation() }
  const statusLabel = { uploading: '上传中…', failed: '上传失败', cancelled: '已取消上传', ready: '上传完成，松开后放置' }[upload.status]
  return { setCardEl, onImageLoad, onMouseDown, stopPointer, stopContextMenu, statusLabel, canRetry: upload.status === 'failed' || upload.status === 'cancelled' }
}

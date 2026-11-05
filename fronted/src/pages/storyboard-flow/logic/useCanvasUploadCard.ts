import { useCallback, type MouseEvent, type SyntheticEvent } from 'react'
import { imageNodeSize } from './graph'
import type { CanvasUploadPreview } from './useCanvasUploads'

export function useCanvasUploadCard(upload: CanvasUploadPreview) {
  const setCardEl = useCallback((el: HTMLDivElement | null) => {
    if (el) el.style.transform = `translate(${upload.x}px, ${upload.y}px)`
  }, [upload.x, upload.y])
  function onImageLoad(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget
    const size = imageNodeSize({ width: image.naturalWidth, height: image.naturalHeight })
    image.parentElement?.style.setProperty('--upload-preview-height', `${size.height}px`)
  }
  function stopPointer(event: MouseEvent) { event.stopPropagation() }
  function stopContextMenu(event: MouseEvent) { event.preventDefault(); event.stopPropagation() }
  return { setCardEl, onImageLoad, stopPointer, stopContextMenu }
}

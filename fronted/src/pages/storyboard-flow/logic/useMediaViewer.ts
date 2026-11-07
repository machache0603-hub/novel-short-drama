import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, SyntheticEvent } from 'react'
import type { NodeMedia } from './types'
import { imagePreviewUrl } from '../../../utils/mediaPreview'
import { useAdaptivePreview } from '../../../hooks/useAdaptivePreview'
import { usePreviewSource } from '../../../hooks/usePreviewSource'

export function useMediaViewer(items: NodeMedia[], onClose: () => void) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [index, setIndex] = useState(0)
  const [originalId, setOriginalId] = useState('')
  const { size, setPreviewEl } = useAdaptivePreview(true, true)
  const activeIndex = Math.min(index, Math.max(0, items.length - 1))
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { dialogRef.current = el }, [])
  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  function onCancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }
  function onBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) onClose()
  }
  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') return
    // 阻止 Delete 等画布快捷键；Tab/Esc 与视频控件继续使用原生行为。
    event.stopPropagation()
  }
  function previous() { setIndex(Math.max(0, activeIndex - 1)) }
  function next() { setIndex(Math.min(items.length - 1, activeIndex + 1)) }
  const active = items[activeIndex]
  const original = !!active && originalId === active.assetId
  const imageSource = usePreviewSource(active?.kind === 'image' ? original ? active.url : imagePreviewUrl(active.url, active.assetId, size) : undefined)
  function viewOriginal() { if(active) setOriginalId(active.assetId) }
  return { active, original, viewOriginal, setPreviewEl, imageSource, position: activeIndex + 1, total: items.length, previous, next, setDialogEl, onCancel, onBackdropClick, onKeyDown }
}

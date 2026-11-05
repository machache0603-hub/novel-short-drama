import { useCallback, useEffect, useRef } from 'react'

function previewAnchor(target: EventTarget | null) {
  if (!(target instanceof Element)) return null
  const anchor = target.closest<HTMLElement>('[data-reference-preview]')
  const button = target.closest('button')
  return anchor && (!button || button === anchor.querySelector('button')) ? anchor : null
}

export function useReferenceImagePreview(workflowId: string, nodeId?: string, videoNodeId?: string) {
  const panel = useRef<HTMLDivElement | null>(null)
  const active = useRef<{ anchor: HTMLElement; url: string; keyboard: boolean } | null>(null)
  const timer = useRef(0)
  const observer = useRef<MutationObserver | null>(null)
  const hide = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = 0
    active.current = null
    observer.current?.disconnect()
    observer.current = null
    if (panel.current) { panel.current.style.display = 'none'; panel.current.style.visibility = 'hidden' }
  }, [])
  const setPreviewEl = useCallback((el: HTMLDivElement | null) => {
    if (!el) hide()
    panel.current = el
  }, [hide])
  const position = useCallback(() => {
    const current = active.current, box = panel.current
    const image = box?.querySelector('img')
    if (!current || !box || timer.current || image?.getAttribute('src') !== current.url || !image.complete || !image.naturalWidth) return
    if (!current.anchor.isConnected || current.anchor.dataset.referencePreview !== current.url) { hide(); return }
    const anchor = current.anchor.getBoundingClientRect()
    if (!anchor.width || !anchor.height) { hide(); return }
    box.style.display = 'block'
    const bounds = box.getBoundingClientRect()
    const width = window.innerWidth, height = window.innerHeight, gap = 10
    const candidates = [
      { x: anchor.left, y: anchor.bottom + gap },
      { x: anchor.left, y: anchor.top - bounds.height - gap },
      { x: anchor.right + gap, y: anchor.top },
      { x: anchor.left - bounds.width - gap, y: anchor.top },
    ]
    const target = candidates.find(point => point.x >= gap && point.y >= gap && point.x + bounds.width <= width - gap && point.y + bounds.height <= height - gap) ?? candidates[0]
    box.style.left = `${Math.max(gap, Math.min(target.x, width - bounds.width - gap))}px`
    box.style.top = `${Math.max(gap, Math.min(target.y, height - bounds.height - gap))}px`
    box.style.visibility = 'visible'
  }, [hide])
  const onError = useCallback(() => {
    const current = active.current
    if (current && !timer.current && panel.current?.querySelector('img')?.getAttribute('src') === current.url) hide()
  }, [hide])
  useEffect(() => {
    let pointerInteraction = false
    const show = (anchor: HTMLElement, keyboard: boolean) => {
      if (active.current?.anchor === anchor) return
      hide()
      const url = anchor.dataset.referencePreview
      if (!url) return
      active.current = { anchor, url, keyboard }
      // 仅预览活跃期间监听素材移除、浮层展开和关闭，避免残留旧图。
      observer.current = new MutationObserver(records => {
        if (!anchor.isConnected || anchor.dataset.referencePreview !== url || records.some(record => record.attributeName === 'data-expanded' && record.target.contains(anchor))) hide()
      })
      observer.current.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-expanded', 'data-reference-preview'] })
      timer.current = window.setTimeout(() => {
        timer.current = 0
        const box = panel.current, image = box?.querySelector('img')
        if (!box || !image || active.current?.anchor !== anchor) return
        image.alt = anchor.dataset.previewName || '参考图片'
        image.src = url
        const name = box.querySelector('span')
        if (name) name.textContent = image.alt
        position()
      }, keyboard ? 0 : 180)
    }
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      const anchor = previewAnchor(event.target)
      if (anchor) show(anchor, false)
    }
    const onPointerOut = (event: PointerEvent) => {
      if (!active.current?.keyboard && previewAnchor(event.relatedTarget) !== active.current?.anchor) hide()
    }
    const onFocus = (event: FocusEvent) => {
      const anchor = previewAnchor(event.target)
      if (!pointerInteraction && anchor) show(anchor, true)
    }
    const onBlur = (event: FocusEvent) => { if (previewAnchor(event.relatedTarget) !== active.current?.anchor) hide() }
    const onPointerDown = () => { pointerInteraction = true; hide() }
    const onKeyDown = (event: KeyboardEvent) => {
      pointerInteraction = false
      // 先关闭最上层预览，下一次 Esc 再交给菜单或编辑器。
      if (event.key === 'Escape' && active.current) { event.preventDefault(); event.stopImmediatePropagation(); hide() }
    }
    const onHidden = () => { if (document.hidden) hide() }
    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('focusin', onFocus, true)
    document.addEventListener('focusout', onBlur, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('scroll', hide, true)
    document.addEventListener('flowviewport', hide, true)
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', hide)
    window.addEventListener('blur', hide)
    return () => {
      hide()
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('focusin', onFocus, true)
      document.removeEventListener('focusout', onBlur, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('scroll', hide, true)
      document.removeEventListener('flowviewport', hide, true)
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', hide)
      window.removeEventListener('blur', hide)
    }
  }, [workflowId, nodeId, videoNodeId, hide, position])
  return { setPreviewEl, onLoad: position, onError }
}

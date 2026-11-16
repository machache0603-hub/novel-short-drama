import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { taskNoticePosition, taskNoticeScale } from './taskNoticePresentation'

const HOVER_DELAY_MS = 180
const LEAVE_DELAY_MS = 180
type Mode = 'closed' | 'hover' | 'pinned'

export function useTaskNoticePopover(onDetails: () => void) {
  const [mode, setMode] = useState<Mode>('closed')
  const current = useRef<Mode>('closed')
  const anchor = useRef<HTMLButtonElement | null>(null)
  const panel = useRef<HTMLElement | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const suppressFocus = useRef(false)
  const id = useId()
  const clearTimer = useCallback(() => { clearTimeout(timer.current); timer.current = undefined }, [])
  const close = useCallback(() => { clearTimer(); current.current = 'closed'; setMode('closed') }, [clearTimer])
  const restoreFocus = useCallback(() => {
    suppressFocus.current = true
    anchor.current?.focus({ preventScroll: true })
    suppressFocus.current = false
  }, [])
  const setTriggerEl = useCallback((element: HTMLButtonElement | null) => { anchor.current = element }, [])
  const position = useCallback(() => {
    const element = panel.current
    if (!element || !anchor.current) return
    const bounds = anchor.current.getBoundingClientRect()
    if (!bounds.width || !bounds.height) { close(); return }
    const node = anchor.current.closest('[data-node-id]')
    const card = node?.getBoundingClientRect()
    if (card && (card.right <= 0 || card.left >= window.innerWidth || card.bottom <= 0 || card.top >= window.innerHeight)) { close(); return }
    const scale = taskNoticeScale(Number(anchor.current.closest('[data-canvas-zoom]')?.getAttribute('data-canvas-zoom')))
    element.style.setProperty('--task-notice-scale', String(scale))
    const controls = node?.querySelector('[data-canvas-video-player] [role="toolbar"]')?.getBoundingClientRect()
    const area = card && { left: card.left, right: card.right, top: card.top, bottom: Math.min(card.bottom, controls?.top ?? card.bottom) }
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const basis = taskNoticePosition(bounds, { width: 340 * scale, height: 0 }, viewport, area, scale)
    element.dataset.compact = basis.compact ? 'true' : 'false'
    element.style.setProperty('--task-notice-width', `${basis.width / scale}px`)
    element.style.setProperty('--task-notice-height', `${basis.maxHeight / scale}px`)
    // 测完整内容（含标题、正文、操作和边框），不拿已被 max-height 截短的外框当内容高度。
    const measure = () => ({ width: element.getBoundingClientRect().width, height: (element.scrollHeight + element.offsetHeight - element.clientHeight) * scale })
    let point = taskNoticePosition(bounds, measure(), viewport, area, scale)
    if (point.width !== basis.width) {
      element.style.setProperty('--task-notice-width', `${point.width / scale}px`)
      point = taskNoticePosition(bounds, measure(), viewport, area, scale, point.width)
    }
    element.style.setProperty('--task-notice-x', `${Math.round(point.x)}px`)
    element.style.setProperty('--task-notice-y', `${Math.round(point.y)}px`)
    element.style.setProperty('--task-notice-width', `${point.width / scale}px`)
    element.style.setProperty('--task-notice-height', `${point.maxHeight / scale}px`)
  }, [close])
  const setPanelEl = useCallback((element: HTMLElement | null) => {
    panel.current = element
    position()
    if (!element) return
    if (mode === 'pinned') element.focus({ preventScroll: true })
  }, [mode, position])
  function enter(event: PointerEvent<HTMLElement>) {
    clearTimer()
    if (event.pointerType === 'touch' || current.current !== 'closed') return
    timer.current = setTimeout(() => { current.current = 'hover'; setMode('hover') }, HOVER_DELAY_MS)
  }
  function leave() { clearTimer(); if (current.current !== 'pinned') timer.current = setTimeout(close, LEAVE_DELAY_MS) }
  function focus() {
    clearTimer()
    if (!suppressFocus.current && current.current === 'closed') { current.current = 'hover'; setMode('hover') }
  }
  function blur(event: FocusEvent<HTMLElement>) {
    if (event.relatedTarget instanceof Node && (anchor.current?.contains(event.relatedTarget) || panel.current?.contains(event.relatedTarget))) return
    leave()
  }
  function toggle(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation(); clearTimer()
    if (current.current === 'pinned') close()
    else { current.current = 'pinned'; setMode('pinned') }
  }
  function stopPointer(event: MouseEvent<HTMLElement> | PointerEvent<HTMLElement>) { if (event.button === 0) event.stopPropagation() }
  function stopEvent(event: { stopPropagation: () => void }) { event.stopPropagation() }
  function dismiss() { close(); restoreFocus() }
  function showDetails() { close(); restoreFocus(); onDetails() }
  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape') event.stopPropagation()
    else if (current.current !== 'closed') { event.stopPropagation(); event.preventDefault(); dismiss() }
  }
  useEffect(() => {
    if (mode === 'closed') return
    let frame = 0
    function schedulePosition() {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; position() })
    }
    const observer = new ResizeObserver(schedulePosition)
    if (panel.current) observer.observe(panel.current)
    if (anchor.current) observer.observe(anchor.current)
    const canvas = anchor.current?.closest('[data-canvas-zoom]')
    const node = anchor.current?.closest('[data-node-id]')
    if (node) observer.observe(node)
    function outside(event: Event) {
      if (event.target instanceof Node && (anchor.current?.contains(event.target) || panel.current?.contains(event.target))) return
      close()
    }
    function wheel(event: Event) {
      if (event.target instanceof Node && canvas?.contains(event.target)) return
      outside(event)
    }
    function viewport(event: Event) {
      if (!(event.target instanceof Node) || !canvas?.contains(event.target)) return
      schedulePosition()
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopImmediatePropagation(); close(); restoreFocus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('scroll', outside, true)
    document.addEventListener('wheel', wheel, { capture: true, passive: true })
    document.addEventListener('flowviewport', viewport, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('scroll', outside, true)
      document.removeEventListener('wheel', wheel, true)
      document.removeEventListener('flowviewport', viewport, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [mode, close, restoreFocus, position])
  useEffect(() => clearTimer, [clearTimer])
  return { mode, id, setTriggerEl, setPanelEl, enter, leave, focus, blur, toggle, stopPointer, stopEvent, keyDown, dismiss, showDetails }
}

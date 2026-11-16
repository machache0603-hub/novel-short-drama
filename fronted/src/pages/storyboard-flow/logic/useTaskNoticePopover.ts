import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { taskNoticePosition } from './taskNoticePresentation'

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
    const controls = node?.querySelector('[data-canvas-video-player] [role="toolbar"]')?.getBoundingClientRect()
    const area = card && { left: card.left, right: card.right, top: card.top, bottom: Math.min(card.bottom, controls?.top ?? card.bottom) }
    const point = taskNoticePosition(bounds, element.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, area)
    element.style.setProperty('--task-notice-x', `${Math.round(point.x)}px`)
    element.style.setProperty('--task-notice-y', `${Math.round(point.y)}px`)
    element.style.setProperty('--task-notice-width', `${Math.floor(point.width)}px`)
    element.style.setProperty('--task-notice-height', `${Math.floor(point.maxHeight)}px`)
    element.dataset.compact = point.maxHeight < 120 ? 'true' : 'false'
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
    const observer = new ResizeObserver(position)
    if (panel.current) observer.observe(panel.current)
    if (anchor.current) observer.observe(anchor.current)
    function outside(event: Event) {
      if (event.target instanceof Node && (anchor.current?.contains(event.target) || panel.current?.contains(event.target))) return
      close()
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopImmediatePropagation(); close(); restoreFocus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('scroll', outside, true)
    document.addEventListener('wheel', outside, true)
    document.addEventListener('flowviewport', close, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('scroll', outside, true)
      document.removeEventListener('wheel', outside, true)
      document.removeEventListener('flowviewport', close, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [mode, close, restoreFocus, position])
  useEffect(() => clearTimer, [clearTimer])
  return { mode, id, setTriggerEl, setPanelEl, enter, leave, focus, blur, toggle, stopPointer, stopEvent, keyDown, dismiss, showDetails }
}

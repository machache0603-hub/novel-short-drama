import { useCallback, useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { useStableEvent } from './useStableEvent'

// 公共浮层焦点约束；Esc 先关闭当前浮层，不穿透到任务编辑器。
export function useFlowDialog(onClose: () => void) {
  const root = useRef<HTMLElement | null>(null)
  const previousFocus = useRef<Element | null>(null)
  const setDialogEl = useCallback((el: HTMLElement | null) => { if (el && !root.current) previousFocus.current = document.activeElement; root.current = el; el?.focus({ preventScroll: true }) }, [])
  const close = useStableEvent(onClose)
  useEffect(() => () => { const previous = previousFocus.current; if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }) }, [])
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); close(); return }
    if (event.key !== 'Tab') return
    const items = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,textarea,summary,[tabindex="0"]') ?? [])].filter(el => el.getClientRects().length && !el.closest('[inert]'))
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  function onOverlay(event: MouseEvent<HTMLDivElement>) { if (event.target === event.currentTarget) close() }
  return { setDialogEl, onKeyDown, onOverlay }
}

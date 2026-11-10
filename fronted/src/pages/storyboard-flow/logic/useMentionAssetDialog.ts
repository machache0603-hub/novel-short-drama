import { useCallback, useLayoutEffect, useRef, type KeyboardEvent } from 'react'

// Keep the picker above the editor in the keyboard flow. In particular Escape
// must cancel selection, rather than close the canvas editor underneath it.
export function useMentionAssetDialog(active: boolean, close: () => void) {
  const panel = useRef<HTMLDivElement | null>(null)
  const setPanel = useCallback((el: HTMLDivElement | null) => { panel.current = el }, [])
  useLayoutEffect(() => { if (active) panel.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true }) }, [active])
  function onKeyDown(event: KeyboardEvent) {
    if (!active) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (event.key !== 'Tab') return
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select') ?? []).filter(el => el.getClientRects().length)
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  return { setPanel, onKeyDown }
}

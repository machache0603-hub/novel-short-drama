import { useLayoutEffect, useRef, type PointerEvent } from 'react'
import type { MentionMenuItem, MentionView } from './useVideoComposer'
import { useStableEvent } from './useStableEvent'

export function useReferenceMenuHover(view: MentionView, open: (view: MentionView) => void, close: (index?: number) => void, highlight: (index: number) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const exitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const closingPanel = useRef<HTMLElement | null>(null)
  const pending = useRef<(() => void) | undefined>(undefined)
  const previous = useRef<{ x: number; y: number } | undefined>(undefined)
  const cancel = useStableEvent(() => {
    clearTimeout(timer.current); clearTimeout(exitTimer.current)
    timer.current = undefined; exitTimer.current = undefined; pending.current = undefined
    if (closingPanel.current) delete closingPanel.current.dataset.closing
    closingPanel.current = null
  })
  const openLatest = useStableEvent(open), closeLatest = useStableEvent(close)
  useLayoutEffect(() => { cancel(); return cancel }, [view, cancel])
  function schedule(action: () => void, delay: number) {
    clearTimeout(timer.current); pending.current = action
    timer.current = setTimeout(() => { pending.current = undefined; action() }, delay)
  }
  function enterRoot(event: PointerEvent, item: MentionMenuItem, index: number) {
    cancel()
    if (event.pointerType !== 'mouse') return
    if (document.activeElement instanceof Element && document.activeElement.closest('[data-reference-search]')) return
    highlight(index)
    if (item.action === 'canvas' || item.action === 'assets') {
      const source = item.action
      if (view !== source) schedule(() => openLatest(source), 140)
    } else if (view !== 'linked') schedule(() => closeLatest(index), 180)
  }
  function leave(event: PointerEvent) {
    cancel()
    if (event.currentTarget.contains(document.activeElement)) return
    if (event.pointerType === 'mouse' && view !== 'linked') {
      schedule(closeLatest, 260)
      const panel = event.currentTarget.querySelector<HTMLElement>('[data-reference-submenu]')
      closingPanel.current = panel
      exitTimer.current = setTimeout(() => { if (panel?.isConnected) panel.dataset.closing = 'true' }, 120)
    }
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const last = previous.current
    previous.current = { x: event.clientX, y: event.clientY }
    if (!last || !pending.current || event.pointerType !== 'mouse') return
    const side = event.currentTarget.dataset.side
    const direction = side === 'right' ? 1 : side === 'left' ? -1 : 0
    const child = event.currentTarget.querySelector<HTMLElement>('[data-reference-submenu]')?.getBoundingClientRect()
    // Crossing another source on a diagonal path into the open panel must not
    // replace that panel. Renew only while the pointer moves toward its edge.
    if (child && direction * (event.clientX - last.x) > 0 && event.clientY >= child.top - 8 && event.clientY <= child.bottom + 8) schedule(pending.current, 300)
  }
  return { enterRoot, leave, move, cancel }
}

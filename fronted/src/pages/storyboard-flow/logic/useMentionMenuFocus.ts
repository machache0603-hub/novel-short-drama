import { useCallback, useEffect, useRef } from 'react'
import { useStableEvent } from './useStableEvent'

// Search can own focus without closing the portal. Leaving for the canvas or
// another control still commits the original editor draft and closes the menu.
export function useMentionMenuFocus(positionRef: (el: HTMLDivElement | null) => void, close: () => void) {
  const menu = useRef<HTMLDivElement | null>(null)
  const closeLatest = useStableEvent(close)
  const setMenuEl = useCallback((el: HTMLDivElement | null) => { menu.current = el; positionRef(el) }, [positionRef])
  useEffect(() => {
    function outside(event: Event) {
      const el = menu.current, target = event.target
      if (!el?.isConnected || !(target instanceof Node) || el.contains(target)) return
      const editor = document.querySelector('[aria-label="任务输入内容"]')
      if (!editor?.contains(target)) closeLatest()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside) }
  }, [closeLatest])
  return setMenuEl
}

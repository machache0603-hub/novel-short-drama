import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useStableEvent } from './useStableEvent'

// 标题栏历史输出只负责展示已有结果，不触发执行或改变当前输入。
export function useNodeOutputHistory(flushDrafts: () => unknown) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement | null>(null)
  const id = useId()
  const setRootEl = useCallback((el: HTMLDivElement | null) => { root.current = el }, [])
  const close = useStableEvent((restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus) root.current?.querySelector<HTMLButtonElement>('[aria-expanded]')?.focus({ preventScroll: true })
  })
  function toggle() {
    flushDrafts()
    if (open) close()
    else setOpen(true)
  }
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) close(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !root.current?.closest('[role="dialog"]')?.contains(document.activeElement)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open, close])
  return { open, id, setRootEl, toggle, close }
}

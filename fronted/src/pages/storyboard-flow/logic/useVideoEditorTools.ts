import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useStableEvent } from './useStableEvent'

type VideoTool = 'materials' | 'advanced'

export function useVideoEditorTools(flushDrafts: () => unknown) {
  const [open, setOpen] = useState<VideoTool | null>(null)
  const rootRef = useRef<HTMLElement | null>(null)
  const id = useId()
  const setToolsEl = useCallback((el: HTMLElement | null) => { rootRef.current = el }, [])
  // 收起前触发失焦和公共草稿提交，自定义接口名称、记忆字段不会因隐藏丢失。
  const commit = useStableEvent(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement && rootRef.current?.contains(active)) active.blur()
    flushDrafts()
  })
  const close = useStableEvent((restoreFocus = true) => {
    if (!open) return
    commit()
    setOpen(null)
    if (restoreFocus) rootRef.current?.querySelector<HTMLButtonElement>(`[data-tool="${open}"]`)?.focus({ preventScroll: true })
  })
  const toggle = useStableEvent((tool: VideoTool) => {
    if (open === tool) close()
    else { commit(); setOpen(tool) }
  })
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      const root = rootRef.current
      if (event.target instanceof Node && root?.closest('[role="dialog"]')?.contains(event.target) && !root.contains(event.target)) close(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !rootRef.current?.closest('[role="dialog"]')?.contains(document.activeElement)) return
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
  return { open, toggle, close, setToolsEl, materialsId: `${id}-materials`, advancedId: `${id}-advanced` }
}

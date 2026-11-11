import { useCallback, useLayoutEffect, useRef } from 'react'
import type { NodeBox } from './graph'
import { pointInSelection, selectionBounds, type SelectionRect } from './canvasSelection'
import { useStableEvent } from './useStableEvent'

// The retained marquee lives in world coordinates, follows grouped dragging,
// and never intercepts node/port interactions. Hit testing includes empty gaps.
export function useSelectionOutline(ids: ReadonlySet<string>, getBox: (id: string) => NodeBox | undefined) {
  const element = useRef<HTMLDivElement | null>(null)
  const selecting = useRef(false)
  const retained = useRef<{ ids: ReadonlySet<string>; rect: SelectionRect; bounds: SelectionRect } | null>(null)
  const currentRect = useStableEvent(() => {
    const bounds = selectionBounds(ids, getBox)
    if (!bounds) return null
    const saved = retained.current
    if (saved && saved.ids.size === ids.size && [...ids].every(id => saved.ids.has(id))) {
      return { left: bounds.left + saved.rect.left - saved.bounds.left, top: bounds.top + saved.rect.top - saved.bounds.top, right: bounds.right + saved.rect.right - saved.bounds.right, bottom: bounds.bottom + saved.rect.bottom - saved.bounds.bottom }
    }
    // 任务名称显示在块上方 24px 内，选框顶部留出名称高度，避免压住标题。
    return { left: bounds.left - 12, top: bounds.top - 34, right: bounds.right + 12, bottom: bounds.bottom + 12 }
  })
  const repaintSelection = useStableEvent(() => {
    const el = element.current
    if (!el) return
    const rect = currentRect()
    el.hidden = selecting.current || !rect
    if (!rect) { retained.current = null; return }
    el.style.left = `${rect.left}px`; el.style.top = `${rect.top}px`
    el.style.width = `${rect.right - rect.left}px`; el.style.height = `${rect.bottom - rect.top}px`
    el.dataset.selectionCount = String(ids.size)
  })
  useLayoutEffect(() => { repaintSelection() })
  const setSelectionEl = useCallback((el: HTMLDivElement | null) => { element.current = el; repaintSelection() }, [repaintSelection])
  const setSelecting = useStableEvent((value: boolean) => { selecting.current = value; if (value) repaintSelection() })
  const retainSelectionRect = useStableEvent((rect: SelectionRect, selected: ReadonlySet<string>) => {
    const bounds = selectionBounds(selected, getBox)
    retained.current = bounds ? { ids: new Set(selected), rect, bounds } : null
  })
  const insideSelection = useStableEvent((point: { x: number; y: number }) => pointInSelection(currentRect(), point))
  return { setSelectionEl, repaintSelection, setSelecting, retainSelectionRect, insideSelection }
}

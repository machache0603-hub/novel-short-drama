import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStableEvent } from './useStableEvent'

export function virtualRange(count: number, rowHeight: number, top: number, height: number) {
  const start = Math.min(Math.max(0, count - 1), Math.max(0, Math.floor(top / rowHeight) - 4))
  return { start, end: Math.min(count, start + Math.ceil(height / rowHeight) + 8) }
}

export function useVirtualRows<T>(items: T[], rowHeight: number) {
  const [viewport, setViewport] = useState({ top: 0, height: 320 })
  const observer = useRef<ResizeObserver | null>(null)
  const topEl = useRef<HTMLDivElement | null>(null)
  const bottomEl = useRef<HTMLDivElement | null>(null)
  const range = virtualRange(items.length, rowHeight, viewport.top, viewport.height)
  const rows = useMemo(() => items.slice(range.start, range.end).map((item, i) => ({ item, index: range.start + i })), [items, range.start, range.end])
  const setScrollEl = useStableEvent((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    if (!el) return
    observer.current = new ResizeObserver(() => setViewport({ top: el.scrollTop, height: el.clientHeight }))
    observer.current.observe(el)
  })
  const onScroll = useStableEvent((event: React.UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    setViewport({ top: el.scrollTop, height: el.clientHeight })
  })
  const setTopEl = useStableEvent((el: HTMLDivElement | null) => { topEl.current = el; if (el) el.style.height = range.start * rowHeight + 'px' })
  const setBottomEl = useStableEvent((el: HTMLDivElement | null) => { bottomEl.current = el; if (el) el.style.height = (items.length - range.end) * rowHeight + 'px' })
  useLayoutEffect(() => {
    if (topEl.current) topEl.current.style.height = range.start * rowHeight + 'px'
    if (bottomEl.current) bottomEl.current.style.height = (items.length - range.end) * rowHeight + 'px'
  }, [range.start, range.end, items.length, rowHeight])
  useEffect(() => () => observer.current?.disconnect(), [])
  return { rows, setScrollEl, onScroll, setTopEl, setBottomEl }
}

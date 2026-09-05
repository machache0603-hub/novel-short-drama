import { useCallback, useRef, useState } from 'react'

const COLLAPSED_LINES = 5

// 角色描述按实际排版行数判断是否需要折叠，宽度变化时同步重新测量。
export function useCharacterDescription(content: string) {
  const [expanded, setExpanded] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const resizeObserverRef = useRef<ResizeObserver | null>(null)
  const measureFrameRef = useRef<number | null>(null)

  const setTextEl = useCallback((element: HTMLSpanElement | null) => {
    resizeObserverRef.current?.disconnect()
    resizeObserverRef.current = null
    if (measureFrameRef.current !== null) cancelAnimationFrame(measureFrameRef.current)
    measureFrameRef.current = null
    if (!element) return

    setExpanded(false)
    if (!content) {
      setHasMore(false)
      return
    }
    const measure = () => {
      const lineHeight = Number.parseFloat(window.getComputedStyle(element).lineHeight)
      setHasMore(Number.isFinite(lineHeight) && element.scrollHeight > lineHeight * COLLAPSED_LINES + 1)
    }

    measure()
    measureFrameRef.current = requestAnimationFrame(measure)
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserverRef.current = new ResizeObserver(measure)
      resizeObserverRef.current.observe(element)
    }
  }, [content])

  const toggleExpanded = useCallback(() => {
    setExpanded((current) => !current)
  }, [])

  return { expanded, hasMore, setTextEl, toggleExpanded }
}

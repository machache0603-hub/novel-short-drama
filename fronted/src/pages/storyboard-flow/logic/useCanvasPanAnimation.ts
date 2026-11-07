import { useCallback, useEffect, useRef } from 'react'
import { useStableEvent } from './useStableEvent'

interface Point { x: number; y: number }

// 每帧沿用现有视角更新，同时同步网格和缩放数字；取消时停在最后显示的位置。
export function useCanvasPanAnimation(onFrame: (pan: Point) => void) {
  const frame = useRef(0)
  const render = useStableEvent(onFrame)
  const cancel = useCallback(() => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
  }, [])
  const start = useCallback((from: Point, destination: () => Point) => {
    cancel()
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      render(destination())
      return
    }
    const startedAt = performance.now()
    const step = (time: number) => {
      const progress = Math.min(1, Math.max(0, (time - startedAt) / 320))
      const eased = 1 - (1 - progress) ** 3
      const to = destination()
      render({ x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased })
      frame.current = progress < 1 ? requestAnimationFrame(step) : 0
    }
    frame.current = requestAnimationFrame(step)
  }, [cancel, render])
  useEffect(() => cancel, [cancel])
  return { start, cancel }
}

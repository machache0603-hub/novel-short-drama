import { useCallback, useEffect, useRef } from 'react'

// 一帧内同类写入合并为最后一次；松手时同步 flush，保证末尾坐标不丢。
export function useFrameQueue() {
  const tasks = useRef(new Map<string, () => void>())
  const frame = useRef(0)
  const flush = useCallback(() => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const pending = [...tasks.current.values()]
    tasks.current.clear()
    pending.forEach((task) => task())
  }, [])
  const enqueue = useCallback((key: string, task: () => void) => {
    tasks.current.set(key, task)
    if (!frame.current) frame.current = requestAnimationFrame(flush)
  }, [flush])
  useEffect(() => () => { cancelAnimationFrame(frame.current); tasks.current.clear() }, [])
  return { enqueue, flush }
}

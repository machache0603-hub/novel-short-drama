import { useCallback, useLayoutEffect, useRef } from 'react'

// 长寿命 DOM 监听器/记忆化子组件总是调用最新逻辑，不捕获旧工作流。
export function useStableEvent<Args extends unknown[], Result>(handler: (...args: Args) => Result) {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler })
  return useCallback((...args: Args) => latest.current(...args), [])
}

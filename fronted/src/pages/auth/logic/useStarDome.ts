// 星穹画布的挂载 hook:回调式 ref,挂载即启动动画,卸载自动停止。
import { useCallback, useRef } from 'react'
import { startStarDome } from './starDome'

export function useStarDome() {
  const stopRef = useRef<(() => void) | null>(null)
  const setCanvasEl = useCallback((el: HTMLCanvasElement | null) => {
    stopRef.current?.()
    stopRef.current = el ? startStarDome(el) : null
  }, [])
  return { setCanvasEl }
}

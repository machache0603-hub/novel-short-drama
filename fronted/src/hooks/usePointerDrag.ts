import { useCallback, useEffect, useRef } from 'react'
import styles from '../styles/pointerDrag.module.css'

// 页面卸载或新拖拽开始时解绑旧监听器，不把闭包和 DOM 留在 window 上。
export function usePointerDrag() {
  const cleanup = useRef<() => void>(() => {})
  useEffect(() => () => cleanup.current(), [])
  const cancelDrag = useCallback(() => cleanup.current(), [])
  const trackDrag = useCallback((move: (event: MouseEvent) => void, up: (event: MouseEvent) => void, onCancel?: () => void) => {
    cleanup.current()
    const preventSelection = (event: Event) => event.preventDefault()
    document.documentElement.classList.add(styles.dragging)
    document.addEventListener('selectstart', preventSelection, true)
    document.addEventListener('dragstart', preventSelection, true)
    const detach = () => {
      document.documentElement.classList.remove(styles.dragging)
      document.removeEventListener('selectstart', preventSelection, true)
      document.removeEventListener('dragstart', preventSelection, true)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', end)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', onKey)
      cleanup.current = () => {}
    }
    const end = (event: MouseEvent) => { detach(); up(event) }
    const cancel = () => { detach(); onCancel?.() }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel() }
    cleanup.current = cancel
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', end)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey)
  }, [])
  return { trackDrag, cancelDrag }
}

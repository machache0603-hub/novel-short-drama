import { useCallback, useEffect, useRef } from 'react'
import styles from '../../../styles/pointerDrag.module.css'

// Pointer gestures can leave the SVG. Suppress native selection until the gesture ends.
export function useCanvasSelectionLock() {
  const cleanup = useRef<() => void>(() => {})
  const unlockSelection = useCallback(() => cleanup.current(), [])
  useEffect(() => () => cleanup.current(), [])
  const lockSelection = useCallback((pointerId: number, onCancel: () => void) => {
    cleanup.current()
    const prevent = (event: Event) => event.preventDefault()
    const end = (event: PointerEvent) => { if (event.pointerId === pointerId) cleanup.current() }
    const cancel = () => { cleanup.current(); onCancel() }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel() }
    document.documentElement.classList.add(styles.dragging)
    document.addEventListener('selectstart', prevent, true)
    document.addEventListener('dragstart', prevent, true)
    window.addEventListener('pointerup', end, true)
    window.addEventListener('pointercancel', end, true)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey)
    cleanup.current = () => {
      document.documentElement.classList.remove(styles.dragging)
      document.removeEventListener('selectstart', prevent, true)
      document.removeEventListener('dragstart', prevent, true)
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('pointercancel', end, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', onKey)
      cleanup.current = () => {}
    }
  }, [])
  return { lockSelection, unlockSelection }
}

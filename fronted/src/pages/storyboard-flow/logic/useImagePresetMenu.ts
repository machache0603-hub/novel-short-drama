import type { KeyboardEvent } from 'react'
import { useCanvasCreateMenu } from './useCanvasCreateMenu'

export function useImagePresetMenu(onChoose: (id: string | null) => void) {
  const menu = useCanvasCreateMenu()
  function choose(id: string | null) { menu.close(); onChoose(id) }
  function onKeyDown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') return
    menu.onKeyDown(event)
    if (menu.open) event.stopPropagation()
  }
  return { ...menu, choose, onKeyDown }
}

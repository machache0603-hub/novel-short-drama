import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import type { CtxMenuState } from './types'
import { canvasHistoryShortcut } from './editHistory'

export function stopContextMenu(event: Pick<MouseEvent, 'preventDefault' | 'stopPropagation'>) {
  event.preventDefault()
  event.stopPropagation()
}

// 文本编辑区仍保留原生复制/粘贴菜单，不冒泡到节点或画布菜单。
export function keepTextContextMenu(event: Pick<MouseEvent, 'target' | 'stopPropagation'>) {
  if (!(event.target instanceof Element) || !event.target.closest('input, textarea, select, [contenteditable]')) return false
  event.stopPropagation()
  return true
}

export function contextMenuPosition(x: number, y: number, width: number, height: number, viewportWidth: number, viewportHeight: number) {
  return {
    x: Math.max(8, Math.min(x, viewportWidth - width - 8)),
    y: Math.max(8, Math.min(y, viewportHeight - height - 8)),
  }
}

// 键盘唤起右键菜单时浏览器可能提供 (0, 0)，使用触发控件作为锚点。
export function contextMenuAnchor(event: { clientX?: number; clientY?: number; currentTarget: Element }) {
  const x = event.clientX ?? 0, y = event.clientY ?? 0
  if (x !== 0 || y !== 0) return { x, y }
  const rect = event.currentTarget.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

export function contextMenuIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null
  switch (key) {
    case 'ArrowDown': return (current + 1) % count
    case 'ArrowUp': return current <= 0 ? count - 1 : current - 1
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}

// 每次打开菜单时固定操作目标，菜单位置/焦点不再由整页的被动 effect 管理。
export function useFlowContextMenu() {
  const [menu, setMenu] = useState<CtxMenuState | null>(null)
  const element = useRef<HTMLDivElement | null>(null)
  const opener = useRef<HTMLElement | SVGElement | null>(null)
  const setMenuEl = useCallback((el: HTMLDivElement | null) => { element.current = el }, [])

  useLayoutEffect(() => {
    const el = element.current
    if (!el || !menu) return
    const rect = el.getBoundingClientRect()
    const centered = menu.kind === 'edge' && menu.edgeAction === 'cut'
    const point = contextMenuPosition(menu.x - (centered ? rect.width / 2 : 0), menu.y - (centered ? rect.height / 2 : 0), rect.width, rect.height, window.innerWidth, window.innerHeight)
    el.style.left = `${point.x}px`
    el.style.top = `${point.y}px`
    if ((document.activeElement instanceof HTMLElement || document.activeElement instanceof SVGElement) && !el.contains(document.activeElement)) opener.current = document.activeElement
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !element.current?.contains(event.target)) setMenu(null)
    }
    const close = () => setMenu(null)
    const onViewport = () => { if (menu.kind === 'edge') close() }
    const scroll = (event: Event) => {
      if (event.target instanceof Node && element.current?.contains(event.target)) return
      close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('contextmenu', outside, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    document.addEventListener('scroll', scroll, true)
    document.addEventListener('flowviewport', onViewport, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('contextmenu', outside, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      document.removeEventListener('scroll', scroll, true)
      document.removeEventListener('flowviewport', onViewport, true)
    }
  }, [menu])

  const onMenuKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (canvasHistoryShortcut(event.nativeEvent)) return
    // 保存仍交给页面快捷键处理，避免菜单获焦后触发浏览器的“网页另存为”。
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') return
    // 菜单中的 Delete 等不能落到画布的快捷键监听器。
    event.stopPropagation()
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      opener.current?.focus({ preventScroll: true })
      setMenu(null)
      return
    }
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(button => button.closest('[role=menu]') === event.currentTarget)
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = contextMenuIndex(event.key, current, buttons.length)
    if (next === null) return
    event.preventDefault()
    buttons[next]?.focus()
  }, [])

  return { menu, setMenu, setMenuEl, onMenuKeyDown }
}

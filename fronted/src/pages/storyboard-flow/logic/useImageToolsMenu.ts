import { useCallback, useRef, useState, type MouseEvent, type ToggleEvent } from 'react'

export function useImageToolsMenu() {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const setMenuEl = useCallback((element: HTMLDivElement | null) => { menuRef.current = element }, [])
  const toggleMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const menu = menuRef.current
    if (!menu) return
    if (menu.matches(':popover-open')) { menu.hidePopover(); return }
    const button = event.currentTarget
    const anchor = button.getBoundingClientRect()
    menu.style.setProperty('--menu-scale', '1')
    menu.style.maxHeight = 'none'
    menu.showPopover()
    const width = menu.offsetWidth
    const naturalHeight = menu.offsetHeight
    const below = anchor.bottom + 8
    const belowSpace = window.innerHeight - below - 12
    const aboveSpace = anchor.top - 20
    const upward = naturalHeight > belowSpace && aboveSpace > belowSpace
    const height = Math.min(naturalHeight, Math.max(80, upward ? aboveSpace : belowSpace))
    const toolbarRight = button.closest('[role="toolbar"]')?.getBoundingClientRect().right ?? anchor.right
    menu.style.maxHeight = `${height}px`
    menu.style.left = `${Math.max(12, Math.min(toolbarRight - width, window.innerWidth - width - 12))}px`
    menu.style.top = `${Math.max(12, upward ? anchor.top - height - 8 : below)}px`
  }
  const onToggle = (event: ToggleEvent<HTMLDivElement>) => setOpen(event.newState === 'open')
  return { setMenuEl, toggleMenu, onToggle, open }
}

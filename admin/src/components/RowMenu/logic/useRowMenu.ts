import { useEffect, useId, useRef, useState } from 'react'
import type { ToggleEvent } from 'react'

// 原生 popover 在顶层显示，避免被可横向滚动的表格裁剪；点击外部和 Esc 原生关闭，滚动或缩放窗口时收起。
export function useRowMenu() {
  const id = useId()
  const button = useRef<HTMLButtonElement | null>(null)
  const menu = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) menu.current?.hidePopover()
    }
    window.addEventListener('resize', close)
    document.addEventListener('scroll', close, true)
    return () => { window.removeEventListener('resize', close); document.removeEventListener('scroll', close, true) }
  }, [open])
  function onToggle(event: ToggleEvent<HTMLDivElement>) {
    const showing = event.newState === 'open'
    setOpen(showing)
    if (!showing || !button.current) return
    const rect = button.current.getBoundingClientRect(), element = event.currentTarget
    const left = Math.max(8, Math.min(window.innerWidth - element.offsetWidth - 8, rect.right - element.offsetWidth))
    const top = rect.bottom + element.offsetHeight + 12 > window.innerHeight ? Math.max(8, rect.top - element.offsetHeight - 4) : rect.bottom + 4
    element.style.setProperty('--menu-left', `${left}px`)
    element.style.setProperty('--menu-top', `${top}px`)
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }
  return {
    id, open, onToggle,
    setButtonEl: (el: HTMLButtonElement | null) => { button.current = el },
    setMenuEl: (el: HTMLDivElement | null) => { menu.current = el },
    hide: () => menu.current?.hidePopover(),
  }
}

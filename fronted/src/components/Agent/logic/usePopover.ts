import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

// 输入区的小型上拉菜单（“+”菜单、模式菜单）与对话行“⋯”菜单共用：打开后聚焦已选项或第一项，
// 方向键 / Home / End 移动，Esc 关闭并回到触发按钮，Tab 或点击菜单外关闭。
// 菜单与触发按钮都带 data-agent-popover="<name>"，用于判断点击是否在菜单外。
export function usePopover(name: string) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null), menu = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const el = menu.current
    ;(el?.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled)') ?? el?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)'))?.focus()
    const outside = (event: PointerEvent) => { if (!(event.target instanceof Element) || !event.target.closest(`[data-agent-popover="${name}"]`)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, name])
  function close(focus = false) { setOpen(false); if (focus) requestAnimationFrame(() => { if (trigger.current?.isConnected) trigger.current.focus() }) }
  function toggle() { setOpen(value => !value) }
  function menuKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return }
    if (event.key === 'Tab') { close(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])
    if (!items.length) return
    const at = items.indexOf(document.activeElement as HTMLElement), down = event.key === 'ArrowDown'
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : at < 0 ? 0 : (at + (down ? 1 : items.length - 1)) % items.length
    items[next]?.focus()
  }
  return { open, toggle, close, show: () => setOpen(true), menuKey, setMenu: (el: HTMLDivElement | null) => { menu.current = el }, setTrigger: (el: HTMLButtonElement | null) => { trigger.current = el } }
}
export type Popover = ReturnType<typeof usePopover>

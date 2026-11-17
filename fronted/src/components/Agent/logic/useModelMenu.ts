import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

interface Options {
  disabled: boolean
  onPick: (ref: string) => void
  /** 打开“设置 → 我的模型”；returnTo 为关闭设置后回到的元素。代看时不提供。 */
  onManage?: (returnTo: HTMLElement | null) => void
}

// 模型上拉菜单的打开状态、键盘与焦点：方向键在模型间移动，Enter 选择，Esc 关闭并回到触发按钮；点击菜单外关闭。
// 菜单向上展开，最大高度按输入区上方到面板顶部的空间计算，不越出面板。
export function useModelMenu(options: Options) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null), menu = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const el = menu.current
    ;(el?.querySelector<HTMLElement>('input') ?? el?.querySelector<HTMLElement>('[aria-checked="true"]') ?? el?.querySelector<HTMLElement>('[role^="menuitem"]'))?.focus()
    const outside = (event: PointerEvent) => { if (!(event.target instanceof Element) || !event.target.closest('[data-agent-model-menu]')) { setOpen(false); setQuery(''); setExpanded(false) } }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function focusTrigger() { requestAnimationFrame(() => { if (trigger.current?.isConnected) trigger.current.focus() }) }
  function close(focus = false) { setOpen(false); setQuery(''); setExpanded(false); if (focus) focusTrigger() }
  function toggle() { if (options.disabled) return; setQuery(''); setExpanded(false); setOpen(value => !value) }
  // “更多模型”：展开全部模型，焦点移到搜索框（有时）或原先未列出的第一个模型。
  function showMore(firstHidden: number) {
    setExpanded(true)
    requestAnimationFrame(() => {
      const el = menu.current
      ;(el?.querySelector<HTMLElement>('input') ?? el?.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[firstHidden])?.focus()
    })
  }
  function pick(ref: string) { options.onPick(ref); close(true) }
  function manage() { const back = trigger.current; close(); options.onManage?.(back) }
  function triggerKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    if (!open && !options.disabled) { setQuery(''); setExpanded(false); setOpen(true) }
  }
  function menuKey(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return
    const inInput = event.target instanceof HTMLInputElement
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (inInput && query) setQuery(''); else close(true); return }
    if (event.key === 'Tab') { close(); return }
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"],[role="menuitem"]') ?? [])
    if (event.key === 'Enter' && inInput) { event.preventDefault(); items.find(item => item.getAttribute('role') === 'menuitemradio')?.click(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !items.length) return
    event.preventDefault(); event.stopPropagation()
    const at = items.indexOf(document.activeElement as HTMLElement), down = event.key === 'ArrowDown'
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : at < 0 ? (down ? 0 : items.length - 1) : (at + (down ? 1 : items.length - 1)) % items.length
    items[next]?.focus()
  }
  function setMenu(el: HTMLDivElement | null) {
    menu.current = el
    // 可用高度 = 模型按钮上沿到对话区顶部的距离（菜单贴着按钮向上展开）。
    const anchor = el?.parentElement, area = el?.closest('[data-agent-composer]')?.parentElement
    if (el && anchor && area) el.style.setProperty('--menu-max', `${Math.max(140, Math.round(anchor.getBoundingClientRect().top - area.getBoundingClientRect().top - 64))}px`)
  }
  return { open, query, setQuery, expanded, showMore, toggle, close, pick, manage, triggerKey, menuKey, setMenu, setTrigger: (el: HTMLButtonElement | null) => { trigger.current = el } }
}
export type ModelMenu = ReturnType<typeof useModelMenu>

// 侧栏：分组折叠（本机记忆）与手机宽度下的抽屉（焦点锁定、Esc 关闭、关闭后焦点回到菜单按钮）。
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { readStoredList, writeStored } from '../../../utils/storage'

const COLLAPSED_KEY = 'admin-nav-collapsed'

export function useSidebar(isPhone: boolean) {
  const [collapsed, setCollapsed] = useState<string[]>(() => readStoredList(COLLAPSED_KEY))
  const [drawerOpen, setDrawerOpen] = useState(false)
  const drawer = useRef<HTMLElement | null>(null)
  const menuButton = useRef<HTMLButtonElement | null>(null)
  const wasOpen = useRef(false)
  const open = drawerOpen && isPhone

  useEffect(() => {
    if (open) drawer.current?.querySelector<HTMLElement>('a[aria-current="page"], a, button')?.focus()
    else if (wasOpen.current) menuButton.current?.focus()
    wasOpen.current = open
  }, [open])

  function toggleGroup(id: string, active: boolean) {
    if (active) return
    const next = collapsed.includes(id) ? collapsed.filter(item => item !== id) : [...collapsed, id]
    setCollapsed(next)
    writeStored(COLLAPSED_KEY, JSON.stringify(next))
  }

  function onDrawerKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      setDrawerOpen(false)
      return
    }
    if (event.key !== 'Tab') return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)'))
      .filter(item => item.offsetParent !== null)
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }

  return {
    collapsed,
    drawerOpen: open,
    toggleGroup,
    openDrawer: () => setDrawerOpen(true),
    closeDrawer: () => setDrawerOpen(false),
    onDrawerKeyDown,
    setDrawerEl: useCallback((el: HTMLElement | null) => { drawer.current = el }, []),
    setMenuButtonEl: useCallback((el: HTMLButtonElement | null) => { menuButton.current = el }, []),
  }
}

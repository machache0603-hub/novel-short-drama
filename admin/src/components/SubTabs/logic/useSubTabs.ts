import type { KeyboardEvent } from 'react'

export interface SubTabItem { id: string; label: string }

export function tabId(prefix: string, id: string) {
  return `${prefix}-tab-${id}`
}

export function panelId(prefix: string) {
  return `${prefix}-panel`
}

// 子页面板的无障碍属性：页面用它包裹当前子页内容。
export function tabPanelProps(prefix: string, active: string) {
  return { role: 'tabpanel' as const, id: panelId(prefix), 'aria-labelledby': tabId(prefix, active), tabIndex: -1 }
}

// 左右方向键 / Home / End 在子页之间移动并立即切换（自动激活），与 hash 同步由 onSelect 负责。
export function useSubTabs(tabs: SubTabItem[], active: string, onSelect: (id: string) => void) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex(tab => tab.id === active)
    let next = -1
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    if (next < 0) return
    event.preventDefault()
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons[next]?.focus()
    if (tabs[next].id !== active) onSelect(tabs[next].id)
  }
  return { onKeyDown }
}

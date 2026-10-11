import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

// 浮层使用屏幕像素：随卡片移动、缩放与视口变化定位，编辑器文字不随画布缩小。
export function useMediaCanvasEditor(nodeId: string, close: () => void, flush: () => unknown) {
  const panel = useRef<HTMLElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const setPanelEl = useCallback((el: HTMLElement | null) => { panel.current = el }, [])
  useLayoutEffect(() => {
    let frame = 0, previous = ''
    const position = () => {
      const el = panel.current
      const card = document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(nodeId)}"]`)
      const parent = expanded ? el?.parentElement : el?.offsetParent
      if (el && parent instanceof HTMLElement && card) {
        const area = parent.getBoundingClientRect(), target = card.getBoundingClientRect()
        // Reference composition is about twice the card width; keep a readable
        // floor for model controls instead of a permanently wide empty panel.
        const compactWidth = Math.min(680, Math.max(560, target.width * 1.94))
        const width = Math.min(expanded ? 920 : compactWidth, (expanded ? window.innerWidth : area.width) - 32)
        const left = expanded ? (window.innerWidth - width) / 2 : Math.max(12, Math.min(area.width - width - 12, target.left - area.left + target.width / 2 - width / 2))
        const height = Math.min(expanded ? 480 : 360, (expanded ? window.innerHeight : area.height) - 48)
        const top = expanded ? (window.innerHeight - height) / 2 : Math.max(12, Math.min(target.bottom - area.top + 18, area.height - Math.min(el.offsetHeight, height) - 12))
        const value = `${left},${top},${width},${height}`
        if (value !== previous) {
          el.style.height = expanded ? `${height}px` : ''; el.style.left = `${left}px`; el.style.top = `${top}px`; el.style.width = `${width}px`; el.style.maxHeight = `${height}px`
          previous = value
        }
        const referenceSlot = el.querySelector<HTMLElement>('[data-reference-slot]')
        if (referenceSlot) {
          const slot = referenceSlot.getBoundingClientRect(), editor = el.getBoundingClientRect()
          el.style.setProperty('--reference-x', `${slot.left - editor.left}px`)
          el.style.setProperty('--reference-y', `${slot.top - editor.top}px`)
        }
        el.style.visibility = 'visible'
      } else if (el) el.style.visibility = 'hidden'
      frame = requestAnimationFrame(position)
    }
    position()
    return () => cancelAnimationFrame(frame)
  }, [nodeId, expanded])
  function toggleExpanded() { flush(); setExpanded(value => !value) }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      const open = panel.current?.querySelector<HTMLDetailsElement>('details[open]')
      if (open) { open.open = false; open.querySelector('summary')?.focus(); return }
      if (expanded) { toggleExpanded(); return }
      flush(); close()
    }
    if (expanded && event.key === 'Tab') {
      const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), summary, input:not(:disabled), [contenteditable=true], [tabindex="0"]') ?? []).filter(el => el.getClientRects().length > 0)
      const first = items[0], last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    if (event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation()
  }
  function onPanelClick(event: import('react').MouseEvent) {
    const target = event.target as HTMLElement
    for (const menu of panel.current?.querySelectorAll<HTMLDetailsElement>('details[open]') ?? []) {
      if (!menu.contains(target) || (menu.dataset.closeOnAction === 'true' && target.closest('button'))) menu.open = false
    }
  }
  return { onPanelClick, setPanelEl, expanded, toggleExpanded, onKeyDown }
}

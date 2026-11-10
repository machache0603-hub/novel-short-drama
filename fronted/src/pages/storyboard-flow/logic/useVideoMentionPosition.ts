import { useCallback, useLayoutEffect, useRef } from 'react'
import type { MentionView } from './useVideoComposer'

function contentHeight(panel: HTMLElement) {
  const list = panel.querySelector<HTMLElement>('[data-mention-scroll]')
  return panel.scrollHeight + Math.max(0, (list?.scrollHeight ?? 0) - (list?.clientHeight ?? 0)) + 2
}

export function useVideoMentionPosition(activeId?: string, view: MentionView = 'linked') {
  const menu = useRef<HTMLDivElement | null>(null), submenu = useRef<HTMLDivElement | null>(null)
  const caretOffset = useRef<{ left: number; top: number; height: number } | null>(null)
  const setMenuEl = useCallback((element: HTMLDivElement | null) => { menu.current = element }, [])
  const setSubmenuEl = useCallback((element: HTMLDivElement | null) => { submenu.current = element }, [])
  useLayoutEffect(() => {
    function position() {
      const el = menu.current, sub = submenu.current
      const editor = document.querySelector<HTMLElement>('[aria-label="任务输入内容"]')
      const main = el?.querySelector<HTMLElement>('[data-reference-main]')
      if (!el || !main || !editor) return
      const selection = window.getSelection()
      const range = selection?.rangeCount && editor.contains(selection.anchorNode) ? selection.getRangeAt(0) : null
      const caret = range?.getBoundingClientRect(), bounds = editor.getBoundingClientRect()
      const inMenu = el.contains(document.activeElement)
      if (!inMenu && caret?.height) caretOffset.current = { left: caret.left - bounds.left, top: caret.top - bounds.top, height: caret.height }
      const held = inMenu ? caretOffset.current : null
      const anchor = held ? { left: bounds.left + held.left, top: bounds.top + held.top, bottom: bounds.top + held.top + held.height } : caret?.height ? caret : bounds
      const viewport = window.visualViewport
      const top = viewport?.offsetTop ?? 0, left = viewport?.offsetLeft ?? 0
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight
      const margin = 12, gap = 6, childWidth = 360, childGap = 8
      let menuWidth = Math.min(320, width - margin * 2)
      let x = Math.max(left + margin, Math.min(anchor.left, left + width - menuWidth - margin))
      const side = width >= 700 && x + menuWidth + childGap + childWidth <= left + width - margin ? 'right'
        : width >= 700 && x - childWidth - childGap >= left + margin ? 'left' : 'inline'
      el.dataset.side = side
      if (sub && side === 'inline') {
        menuWidth = Math.min(childWidth, width - margin * 2)
        x = Math.max(left + margin, Math.min(anchor.left, left + width - menuWidth - margin))
      }
      el.style.width = `${menuWidth}px`
      const panel = sub && side === 'inline' ? sub.firstElementChild as HTMLElement : main
      const roomAbove = Math.max(0, anchor.top - top - margin - gap)
      const roomBelow = Math.max(0, top + height - anchor.bottom - margin - gap)
      const desiredHeight = sub && side === 'inline' ? 440 : Math.min(440, contentHeight(panel))
      const above = roomAbove >= desiredHeight || (roomBelow < desiredHeight && roomAbove >= roomBelow)
      const maxHeight = Math.max(0, Math.min(440, above ? roomAbove : roomBelow))
      el.dataset.placement = above ? 'top' : 'bottom'
      el.dataset.compact = String(maxHeight < 260)
      el.style.setProperty('--menu-max-height', `${maxHeight}px`)
      if (sub) {
        sub.style.width = side === 'inline' ? '100%' : `${childWidth}px`
        sub.style.maxHeight = `${side === 'inline' ? maxHeight : Math.min(440, height - margin * 2)}px`
        sub.style.height = sub.style.maxHeight
        sub.style.left = side === 'inline' ? '0' : side === 'right' ? `${menuWidth + childGap}px` : `-${childWidth + childGap}px`
        sub.style.top = '0'
      }
      const y = Math.max(top + margin, Math.min(above ? anchor.top - el.offsetHeight - gap : anchor.bottom + gap, top + height - el.offsetHeight - margin))
      el.style.left = `${x}px`; el.style.top = `${y}px`
      if (sub && side !== 'inline') {
        const source = main.querySelector<HTMLElement>(`[data-source="${view}"]`)
        const sourceTop = source?.getBoundingClientRect().top ?? y
        sub.style.top = `${Math.max(top + margin, Math.min(sourceTop, top + height - sub.offsetHeight - margin)) - y}px`
      }
    }
    position()
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
    const observer = new ResizeObserver(position)
    if (menu.current) {
      observer.observe(menu.current)
      for (const child of menu.current.children) observer.observe(child)
    }
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('selectionchange', position)
    window.visualViewport?.addEventListener('resize', position)
    window.visualViewport?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('selectionchange', position)
      window.visualViewport?.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('scroll', position)
    }
  }, [activeId, view])
  return { setMenuEl, setSubmenuEl }
}

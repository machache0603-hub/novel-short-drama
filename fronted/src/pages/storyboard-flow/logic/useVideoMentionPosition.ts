import { useCallback, useLayoutEffect, useRef } from 'react'

export function useVideoMentionPosition(activeId?: string, view = 'linked') {
  const menu = useRef<HTMLDivElement | null>(null)
  const setMenuEl = useCallback((element: HTMLDivElement | null) => { menu.current = element }, [])
  useLayoutEffect(() => {
    function position() {
      const el = menu.current
      const editor = document.querySelector<HTMLElement>('[aria-label="任务输入内容"]')
      if (!el || !editor) return
      const selection = window.getSelection()
      const range = selection?.rangeCount && editor.contains(selection.anchorNode) ? selection.getRangeAt(0) : null
      const caret = range?.getBoundingClientRect()
      const bounds = editor.getBoundingClientRect()
      const anchor = caret?.height ? caret : bounds
      const viewport = window.visualViewport
      const viewportTop = viewport?.offsetTop ?? 0
      const viewportLeft = viewport?.offsetLeft ?? 0
      const viewportWidth = viewport?.width ?? window.innerWidth
      const viewportHeight = viewport?.height ?? window.innerHeight
      const margin = 12
      const gap = 6
      const width = Math.min(view === 'canvas' ? 360 : 320, viewportWidth - margin * 2)
      el.style.width = `${width}px`
      const roomAbove = Math.max(0, anchor.top - viewportTop - margin - gap)
      const roomBelow = Math.max(0, viewportTop + viewportHeight - anchor.bottom - margin - gap)
      // Measure unconstrained content, so filtering and previous placement cannot
      // make a clipped menu appear to fit on the wrong side.
      const list = el.querySelector<HTMLElement>('[data-mention-scroll]')
      const desiredHeight = Math.min(440, el.scrollHeight + Math.max(0, (list?.scrollHeight ?? 0) - (list?.clientHeight ?? 0)) + 2)
      const above = roomAbove >= desiredHeight || (roomBelow < desiredHeight && roomAbove >= roomBelow)
      el.dataset.placement = above ? 'top' : 'bottom'
      const maxHeight = Math.max(0, Math.min(440, above ? roomAbove : roomBelow))
      el.dataset.compact = String(maxHeight < 260)
      el.style.maxHeight = `${maxHeight}px`
      el.style.left = `${Math.max(viewportLeft + margin, Math.min(anchor.left, viewportLeft + viewportWidth - width - margin))}px`
      el.style.top = `${Math.max(viewportTop + margin, Math.min(above ? anchor.top - el.offsetHeight - gap : anchor.bottom + gap, viewportTop + viewportHeight - el.offsetHeight - margin))}px`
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
  return { setMenuEl }
}

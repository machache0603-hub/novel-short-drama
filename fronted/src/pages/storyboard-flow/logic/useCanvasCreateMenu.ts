import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
export function useCanvasCreateMenu() {
  const delay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(delay.current), [])
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null), popup = useRef<HTMLDivElement | null>(null)
  function setTriggerEl(el: HTMLButtonElement | null) { trigger.current = el }
  function setPopupEl(el: HTMLDivElement | null) { popup.current = el }
  useLayoutEffect(() => {
    if (!open || !trigger.current || !popup.current) return
    const a = trigger.current.getBoundingClientRect(), p = popup.current
    p.style.left = `${a.right + 12 + p.offsetWidth < innerWidth ? a.right + 12 : Math.max(8, a.left - p.offsetWidth - 12)}px`
    p.style.top = `${Math.max(8, Math.min(a.top - 4, innerHeight - p.offsetHeight - 8))}px`
  }, [open])
  function show() { clearTimeout(delay.current); setOpen(true) }
  function hide() { delay.current = setTimeout(() => setOpen(false), 160) }
  function toggle() { setOpen(value => !value) }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); setOpen(true); requestAnimationFrame(() => popup.current?.querySelector<HTMLButtonElement>('button')?.focus()) }
    if (event.key === 'ArrowLeft' || (open && event.key === 'Escape')) { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus() }
    if (popup.current?.contains(event.target as Node) && ['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation()
      const items = Array.from(popup.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
      items[index]?.focus()
    }
  }
  return { open, setTriggerEl, setPopupEl, show, hide, toggle, onKeyDown }
}

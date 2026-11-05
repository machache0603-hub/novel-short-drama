import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react'
import type { RouteModelOption } from './modelOptions'

export function useRouteModelSelect(value: string, options: RouteModelOption[], onChange: (value: string) => void) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement | null>(null)
  const search = useRef({ text: '', time: 0 })
  const selected = options.find(option => option.value === value)
  const activeIndex = Math.min(active, Math.max(0, options.length - 1))

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  useEffect(() => {
    if (open) document.getElementById(`${id}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex, id])

  function toggle() {
    setActive(Math.max(0, options.findIndex(option => option.value === value)))
    setOpen(previous => !previous)
    search.current = { text: '', time: 0 }
  }

  function choose(index: number) {
    const option = options[index]
    if (option) onChange(option.value)
    setOpen(false)
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      return
    }
    if (event.key === 'Tab') { setOpen(false); return }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) choose(activeIndex)
      else toggle()
      return
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const current = open ? activeIndex : options.findIndex(option => option.value === value)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowDown' ? current + 1 : current - 1
      setActive((next + options.length) % Math.max(1, options.length))
      setOpen(true)
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now()
      const text = (now - search.current.time < 700 ? search.current.text : '') + event.key.toLowerCase()
      search.current = { text, time: now }
      const index = options.findIndex(option => option.label.toLowerCase().startsWith(text))
      if (index >= 0) { setActive(index); setOpen(true); event.preventDefault() }
    }
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }

  return {
    id, open, selected, activeId: open ? `${id}-${activeIndex}` : undefined,
    items: options.map((option, index) => ({ ...option, id: `${id}-${index}`, index, selected: option.value === value, active: index === activeIndex })),
    setRootEl: (element: HTMLDivElement | null) => { root.current = element },
    toggle, choose, onKeyDown, onBlur, highlight: setActive,
    preserveFocus: (event: MouseEvent<HTMLButtonElement>) => event.preventDefault(),
  }
}

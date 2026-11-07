import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { AnimationEvent, FocusEvent, KeyboardEvent, MouseEvent } from 'react'

export interface VideoParameterOption { value: string; label: string; icon?: string; disabled?: boolean }

export function nextParameterOption(options: VideoParameterOption[], current: number, direction: number) {
  for (let step = 1; step <= options.length; step++) {
    const index = ((current + step * direction) % options.length + options.length) % options.length
    if (!options[index].disabled) return index
  }
  return -1
}

function menuSide(root: HTMLElement | null) {
  if (!root) return 'bottom'
  const rect = root.getBoundingClientRect()
  let top = 0, bottom = window.innerHeight
  for (let parent = root.parentElement; parent; parent = parent.parentElement) {
    if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) continue
    const bounds = parent.getBoundingClientRect()
    top = Math.max(top, bounds.top)
    bottom = Math.min(bottom, bounds.bottom)
  }
  return bottom - rect.bottom < 232 && rect.top - top > bottom - rect.bottom ? 'top' : 'bottom'
}

export function useVideoParameterSelect<Option extends VideoParameterOption>(value: string | number, options: Option[], onChange: (value: string) => void, preferTop = false, disabled = false) {
  const id = useId()
  const root = useRef<HTMLDivElement | null>(null)
  const search = useRef({ value: '', time: 0 })
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  const open = phase === 'open'
  const [active, setActive] = useState(-1)
  const [side, setSide] = useState('bottom')
  const selected = options.findIndex((option) => option.value === String(value))
  const setRootEl = useCallback((el: HTMLDivElement | null) => { root.current = el }, [])
  const close = useCallback(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setPhase((current) => reducedMotion ? 'closed' : current === 'open' ? 'closing' : current)
  }, [])
  function finishAnimation(event: AnimationEvent) {
    if (event.target === event.currentTarget && phase === 'closing') setPhase('closed')
  }
  function reveal() {
    if (disabled) return
    const nextSide = preferTop && (root.current?.getBoundingClientRect().top ?? 0) > 260 ? 'top' : menuSide(root.current)
    if (preferTop && root.current) {
      const bounds = root.current.getBoundingClientRect()
      root.current.style.setProperty('--canvas-menu-room', `${Math.max(80, nextSide === 'top' ? bounds.top - 20 : window.innerHeight - bounds.bottom - 20)}px`)
    }
    setSide(nextSide)
    setActive(selected >= 0 && !options[selected].disabled ? selected : nextParameterOption(options, -1, 1))
    setPhase('open')
  }
  function choose(index: number) {
    if (disabled || !options[index] || options[index].disabled) return
    onChange(options[index].value)
    search.current = { value: '', time: 0 }
    close()
  }
  function onKeyDown(event: KeyboardEvent) {
    if (disabled) return
    if (event.key === 'Tab') { close(); return }
    if (event.key === 'Escape' && phase !== 'closed') { event.preventDefault(); event.stopPropagation(); close(); return }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) choose(active)
      else reveal()
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      if (!open) reveal()
      else if (event.key === 'Home') setActive(nextParameterOption(options, -1, 1))
      else if (event.key === 'End') setActive(nextParameterOption(options, 0, -1))
      else setActive(nextParameterOption(options, active, event.key === 'ArrowDown' ? 1 : -1))
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now()
      const prefix = (now - search.current.time < 700 ? search.current.value : '') + event.key.toLowerCase()
      search.current = { value: prefix, time: now }
      const index = options.findIndex((option) => !option.disabled && option.label.toLowerCase().startsWith(prefix))
      if (index >= 0) { event.preventDefault(); if (!open) reveal(); setActive(index) }
    }
  }
  function onBlur(event: FocusEvent) { if (!event.currentTarget.contains(event.relatedTarget)) close() }
  function preserveFocus(event: MouseEvent) { event.preventDefault() }
  useEffect(() => {
    if (phase !== 'closing') return
    // 退场期间保留 DOM，但立即禁用交互；动画被浏览器取消时也能完成收起。
    const timer = window.setTimeout(() => setPhase('closed'), 300)
    return () => window.clearTimeout(timer)
  }, [phase])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) close()
    }
    const resize = () => close()
    const reposition = (event: Event) => {
      if (event.target instanceof HTMLElement && event.target.matches('[data-editor-toolbar]') && root.current && event.target.contains(root.current)) { close(); return }
      if (event.target instanceof Node && !root.current?.contains(event.target)) setSide(preferTop && (root.current?.getBoundingClientRect().top ?? 0) > 260 ? 'top' : menuSide(root.current))
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', resize)
    }
  }, [open, close, preferTop])
  useEffect(() => {
    if (!open) return
    const option = root.current?.querySelector<HTMLElement>('[data-active="true"]')
    const list = option?.parentElement
    if (!option || !list) return
    // 只滚动菜单自身，不让键盘选项带动画布或整页滚动。
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight
  }, [active, open])
  return { id, open, phase, side, activeId: open && options[active] ? `${id}-${active}` : undefined, setRootEl, onKeyDown, onBlur, preserveFocus, finishAnimation,
    toggle: () => { if (disabled) return; if (open) close(); else reveal() }, choose, highlight: setActive,
    selectedOption: options[selected], selectedIcon: options[selected]?.icon, label: options[selected]?.label ?? String(value), isDefault: value === '', invalid: !!options[selected]?.disabled,
    items: options.map((option, index) => ({ ...option, index, id: `${id}-${index}`, selected: selected === index, active: active === index })) }
}

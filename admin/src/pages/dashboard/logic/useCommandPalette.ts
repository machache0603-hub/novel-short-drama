// Ctrl/⌘+K 快速跳转：只按页面名称、分组和关键词搜索并跳转页面，不执行任何其他操作。
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react'
import { filterPalette, type PaletteEntry } from './navModel'

export const paletteOptionId = (index: number) => `palette-option-${index}`

export function useCommandPalette(entries: PaletteEntry[]) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const openRef = useRef(false)
  const restore = useRef<HTMLElement | null>(null)
  const results = filterPalette(entries, query)
  const activeIndex = Math.min(active, Math.max(0, results.length - 1))

  const show = useCallback(() => {
    if (openRef.current) return
    restore.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    openRef.current = true
    setQuery('')
    setActive(0)
    setOpen(true)
  }, [])

  const hide = useCallback(() => {
    if (!openRef.current) return
    openRef.current = false
    setOpen(false)
    const target = restore.current
    window.requestAnimationFrame(() => { if (target?.isConnected) target.focus() })
  }, [])

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      // 其他弹窗或抽屉打开时不跳转，避免离开页面丢失未保存的输入。
      if (document.querySelector('dialog[open]:not([data-palette])')) return
      event.preventDefault()
      if (openRef.current) hide()
      else show()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [show, hide])

  function choose(entry: PaletteEntry | undefined) {
    if (!entry) return
    hide()
    window.location.hash = entry.href.slice(1)
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      choose(results[activeIndex])
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!results.length) return
    const next = event.key === 'ArrowDown' ? (activeIndex + 1) % results.length : (activeIndex - 1 + results.length) % results.length
    setActive(next)
    document.getElementById(paletteOptionId(next))?.scrollIntoView({ block: 'nearest' })
  }

  return {
    open,
    query,
    results,
    activeIndex,
    show,
    hide,
    choose,
    onInputKeyDown,
    changeQuery: (event: ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value); setActive(0) },
    hover: (index: number) => setActive(index),
    onCancel: (event: SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); hide() },
    // 点击遮罩（对话框自身而非内容）关闭。
    onBackdropClick: (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) hide() },
    setDialogEl: useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, []),
  }
}

import { useCallback, useLayoutEffect, useRef } from 'react'

// Result text grows with its contents; only the surrounding panel scrolls.
export function useResultTextLayout() {
  const measured = useRef(new WeakMap<HTMLTextAreaElement, { value: string; width: number }>())
  const container = useRef<HTMLDivElement | null>(null)
  const setContainerEl = useCallback((el: HTMLDivElement | null) => { container.current = el }, [])
  const resize = useCallback(() => {
    const root = container.current
    if (!root) return
    const scrollTop = root.scrollTop
    for (const editor of root.querySelectorAll('textarea')) {
      const width = editor.clientWidth
      const previous = measured.current.get(editor)
      if (previous?.value === editor.value && previous.width === width) continue
      measured.current.set(editor, { value: editor.value, width })
      editor.style.setProperty('--result-text-height', '0px')
      editor.style.setProperty('--result-text-height', `${editor.scrollHeight + 2}px`)
    }
    root.scrollTop = scrollTop
  }, [])
  useLayoutEffect(resize)
  useLayoutEffect(() => {
    const root = container.current
    if (!root) return
    let width = -1
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      width = entry.contentRect.width
      resize()
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [resize])
  return { setContainerEl }
}

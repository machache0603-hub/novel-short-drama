import { useCallback, useEffect, useRef } from 'react'

export function useAssetPickerList(loadMore: () => void, next: string, loading: boolean, error: string) {
  const observer = useRef<IntersectionObserver | null>(null)
  const setMoreElement = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    if (!el || !next || loading || error) return
    observer.current = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) loadMore()
    }, { root: el.closest('[data-picker-scroll]'), rootMargin: '0px 0px 120px 0px' })
    observer.current.observe(el)
  }, [loadMore, next, loading, error])
  useEffect(() => () => observer.current?.disconnect(), [])
  return { setMoreElement }
}

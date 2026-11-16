import { useCallback, useSyncExternalStore } from 'react'

// 读取媒体查询结果；布局本身由 CSS 断点决定，这里只用于抽屉的模态语义与焦点管理。
export function useMediaQuery(query: string) {
  const subscribe = useCallback((onChange: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}

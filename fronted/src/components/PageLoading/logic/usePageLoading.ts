import { useLayoutEffect } from 'react'

// 各初始化阶段共用全屏视图，加载期间不让键盘进入后方尚未就绪的工具栏。
export function usePageLoading() {
  useLayoutEffect(() => {
    const root = document.getElementById('root')
    if (!root) return
    const previous = root.inert
    root.inert = true
    return () => { root.inert = previous }
  }, [])
  return typeof document === 'undefined' ? null : document.body
}

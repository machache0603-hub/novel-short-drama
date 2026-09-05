import { useEffect, useRef } from 'react'

// 页面可见时定时执行，并在窗口重新获得焦点时立即执行一次。
// 适合 File System Access API 这类没有稳定变更事件的本地目录来源。
export function useVisiblePolling(enabled: boolean, action: () => Promise<void>, interval = 2000) {
  const enabledRef = useRef(enabled)
  const actionRef = useRef(action)

  useEffect(() => {
    enabledRef.current = enabled
    actionRef.current = action
  })

  useEffect(() => {
    let stopped = false
    let running = false

    async function trigger() {
      if (stopped || running || !enabledRef.current || document.visibilityState === 'hidden') return
      running = true
      try {
        await actionRef.current()
      } finally {
        running = false
      }
    }

    const onFocus = () => void trigger()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void trigger()
    }
    const timer = window.setInterval(() => void trigger(), interval)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      stopped = true
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [interval])
}


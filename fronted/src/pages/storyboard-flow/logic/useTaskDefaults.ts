import { useEffect, useRef, useState } from 'react'
import { getTaskDefaults, type TaskDefaults } from '../../../api/taskDefaults'
import type { TaskDefaultCatalogCache } from './taskDefaultLoading'

export function useTaskDefaults(userId: number | undefined, readOnly: boolean) {
  const [state, setState] = useState<{ userId?: number; value?: TaskDefaults; error?: string }>({})
  const sequence = useRef(0)
  const [catalog, setCatalog] = useState<{ userId?: number; value: TaskDefaultCatalogCache }>({ value: {} })
  useEffect(() => {
    if (!userId || readOnly) return
    let alive = true
    async function refresh() {
      const request = ++sequence.current
      try {
        const value = await getTaskDefaults()
        if (alive && request === sequence.current) setState({ userId, value })
      } catch {
        if (alive && request === sequence.current) setState(previous => previous.userId === userId && previous.value ? previous : { userId, error: '初始化模板读取失败，请打开“模板设置”重试。' })
      }
    }
    function visible() { if (document.visibilityState === 'visible') void refresh() }
    void refresh()
    window.addEventListener('focus', visible)
    return () => { alive = false; window.removeEventListener('focus', visible) }
  }, [userId, readOnly])
  function accept(value: TaskDefaults) { sequence.current++; setState({ userId, value }) }
  function acceptCatalog(value: TaskDefaultCatalogCache) { setCatalog(previous => ({ userId, value: { ...(previous.userId === userId ? previous.value : {}), ...value } })) }
  return { ready: !readOnly && state.userId === userId && !!state.value, value: state.userId === userId ? state.value : undefined, error: state.userId === userId ? state.error : '', accept,
    catalog: catalog.userId === userId ? catalog.value : {}, acceptCatalog }
}

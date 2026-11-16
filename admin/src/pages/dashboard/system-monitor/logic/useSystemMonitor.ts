import { useEffect, useRef, useState } from 'react'
import { fetchSystemMonitor, type SystemSnapshot } from '../../../../api/systemMonitor'
import { monitorView } from './monitorView'

export function useSystemMonitor() {
  const [data, setData] = useState<SystemSnapshot | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [automatic, setAutomatic] = useState(true)
  const automaticRef = useRef(true)
  const reload = useRef<() => void>(() => {})

  useEffect(() => {
    let alive = true, pending = false
    let controller: AbortController | null = null
    async function load(force = false) {
      if (!alive || pending || (!force && (document.hidden || !automaticRef.current))) return
      pending = true
      setBusy(true)
      controller = new AbortController()
      let timedOut = false
      const timeout = window.setTimeout(() => { timedOut = true; controller?.abort() }, 15000)
      try {
        const snapshot = await fetchSystemMonitor(controller.signal)
        if (alive) { setData(snapshot); setError('') }
      } catch (err) {
        if (alive) setError(timedOut ? '采集超时，请重试' : err instanceof Error ? err.message : '监控数据读取失败')
      } finally {
        window.clearTimeout(timeout)
        pending = false
        if (alive) setBusy(false)
      }
    }
    reload.current = () => { void load(true) }
    void Promise.resolve().then(() => load())
    const interval = window.setInterval(() => { void load() }, 5000)
    const visible = () => { if (!document.hidden) void load() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      alive = false
      controller?.abort()
      reload.current = () => {}
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])

  function toggleAutomatic() {
    const next = !automaticRef.current
    automaticRef.current = next
    setAutomatic(next)
    if (next) reload.current()
  }
  function refresh() { reload.current() }
  const warnings = data?.warnings ?? []
  const statusText = error ? '刷新失败' : data ? warnings.length ? '部分指标不可用' : '监控正常' : '等待采集'
  const statusTone: 'warning' | 'success' | 'neutral' = error || warnings.length ? 'warning' : data ? 'success' : 'neutral'
  return { ...monitorView(data), busy, error, automatic, toggleAutomatic, refresh, hasData: data !== null, warnings, statusText, statusTone }
}

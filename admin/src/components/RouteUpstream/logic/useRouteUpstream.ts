import { useEffect, useRef, useState } from 'react'
import { getRouteUpstream, type RouteUpstream } from '../../../api/routeUpstream'
import { routeUpstreamView } from './routeUpstreamView'

export function useRouteUpstream(kind: RouteUpstream['kind'], model: string) {
  const [data, setData] = useState<RouteUpstream | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const alive = useRef(true)
  const generation = useRef(0)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    const current = ++generation.current
    const controller = new AbortController()
    request.current = controller
    getRouteUpstream(kind, model, controller.signal)
      .then(result => { if (alive.current && current === generation.current) setData(result) })
      .catch(reason => { if (alive.current && current === generation.current && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : '获取上游名称与价格失败') })
      .finally(() => { if (alive.current && current === generation.current) setLoading(false) })
    return () => { alive.current = false; request.current?.abort() }
  }, [kind, model])

  async function refresh() {
    if (loading) return
    request.current?.abort()
    const current = ++generation.current
    const controller = new AbortController()
    request.current = controller
    setData(null); setLoading(true); setError('')
    try {
      const result = await getRouteUpstream(kind, model, controller.signal)
      if (alive.current && current === generation.current) setData(result)
    } catch (reason) {
      if (alive.current && current === generation.current && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : '获取上游名称与价格失败')
    } finally {
      if (alive.current && current === generation.current) setLoading(false)
    }
  }

  const currentData = data?.kind === kind && data.model === model ? data : null
  return { ...routeUpstreamView(currentData), loading, error, hasData: !!currentData, refresh: () => void refresh() }
}

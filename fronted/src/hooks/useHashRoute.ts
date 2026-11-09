// 轻量 hash 路由：当前页面均为单层入口，暂不引入 react-router。
import { useEffect, useState } from 'react'
import { requestRouteLeave } from './routeLeaveGuard'

export type Route = 'storyboard-flow' | 'assets' | 'presets' | 'characters' | 'docs' | 'api-access' | 'auth'

function parse(hash: string): Route {
  const p = hash.replace(/^#\/?/, '')
  if (p === 'storyboard-flow') return 'storyboard-flow'
  if (p === 'assets') return 'assets'
  if (p === 'presets') return 'presets'
  if (p === 'characters') return 'characters'
  if (p.split('?')[0] === 'docs') return 'docs'
  if (p === 'api-access') return 'api-access'
  if (p === 'auth') return 'auth'
  return 'assets'
}

export function useHashRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash))

  useEffect(() => {
    let acceptedHash = window.location.hash
    const onChange = () => {
      const nextHash = window.location.hash
      if (parse(nextHash) === parse(acceptedHash)) { acceptedHash = nextHash; return }
      // hash 已变但旧画布尚未卸载；保存成功或明确放弃后才提交路由。
      window.history.replaceState(null, '', window.location.pathname + window.location.search + acceptedHash)
      requestRouteLeave(() => {
        acceptedHash = nextHash
        window.history.replaceState(null, '', window.location.pathname + window.location.search + nextHash)
        setRoute(parse(nextHash))
      })
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return [
    route,
    (r) => {
      window.location.hash = '/' + r
    },
  ]
}

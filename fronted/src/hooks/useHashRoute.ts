// 轻量 hash 路由：当前页面均为单层入口，暂不引入 react-router。
import { useEffect, useState } from 'react'

export type Route = 'workbench' | 'storyboard-flow' | 'assets' | 'presets' | 'characters' | 'docs' | 'api-access' | 'auth'

function parse(hash: string): Route {
  const p = hash.replace(/^#\/?/, '')
  if (p === 'storyboard-flow') return 'storyboard-flow'
  if (p === 'assets') return 'assets'
  if (p === 'presets') return 'presets'
  if (p === 'characters') return 'characters'
  if (p.split('?')[0] === 'docs') return 'docs'
  if (p === 'api-access') return 'api-access'
  if (p === 'auth') return 'auth'
  return 'workbench'
}

export function useHashRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash))

  useEffect(() => {
    const onChange = () => setRoute(parse(window.location.hash))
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

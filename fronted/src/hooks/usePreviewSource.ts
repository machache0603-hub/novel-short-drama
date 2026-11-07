import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { fetchAssetPreview } from '../api/asset'

interface Preview { resource: string; source: string }

// Fetch explicitly so removing a card or changing preview size cancels its
// worker consumer. Keep the previous resolution while the next one is loading.
export function usePreviewSource(url?: string, onFailure?: () => void) {
  const managed = /^\/api\/(?:admin\/users\/\d+\/view\/)?assets\/[^/]+\/preview(?:\?|$)/.test(url || '')
  const resource = (url || '').split('?')[0]
  const [loaded, setLoaded] = useState<Preview | null>(null)
  const current = useRef<Preview | null>(null), urls = useRef<string[]>([])
  const failed = useEffectEvent(() => onFailure?.())
  useEffect(() => {
    const retained = urls.current
    return () => { retained.splice(0).forEach(value => URL.revokeObjectURL(value)) }
  }, [])
  useEffect(() => {
    if (!managed || !url) return
    const controller = new AbortController()
    void fetchAssetPreview(url,controller.signal).then(blob => {
      if(controller.signal.aborted) return
      const source = URL.createObjectURL(blob), value = { resource, source }
      urls.current.push(source)
      while(urls.current.length>2) URL.revokeObjectURL(urls.current.shift()!)
      current.current=value;setLoaded(value)
    }).catch(reason => {
      if(controller.signal.aborted) return
      // A smaller preview may survive a transient upgrade failure, but never
      // an explicit permission denial or deletion from the server.
      if(reason instanceof Error && 'status' in reason && [401,403,404].includes(Number(reason.status))) {
        current.current=null;setLoaded(null);urls.current.splice(0).forEach(value=>URL.revokeObjectURL(value));failed()
      } else if(current.current?.resource!==resource) failed()
    })
    return () => controller.abort()
  }, [url, managed, resource])
  return managed ? loaded?.resource === resource ? loaded.source : undefined : url
}

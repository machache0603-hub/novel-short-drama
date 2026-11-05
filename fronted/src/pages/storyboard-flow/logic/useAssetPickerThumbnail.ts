import { useCallback, useEffect, useRef, useState } from 'react'
import type { PickerPreviewCache } from './assetPickerPreview'

export function useAssetPickerThumbnail(url: string, version: string, cache: PickerPreviewCache) {
  const [preview, setPreview] = useState({ src: '', failed: false })
  const observer = useRef<IntersectionObserver | null>(null)
  const request = useRef<AbortController | null>(null)
  const visible = useRef(false)
  const failed = useRef(false)
  const load = useCallback(() => {
    if (!url || !visible.current || failed.current) return
    request.current?.abort()
    const controller = new AbortController(); request.current = controller
    void cache.load(`${url}:${version}`, url, controller.signal).then(src => {
      if (!controller.signal.aborted) setPreview({ src, failed: false })
    }).catch(() => {
      if (!controller.signal.aborted) { failed.current = true; setPreview({ src: '', failed: true }) }
    })
  }, [url, version, cache])
  const setElement = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect(); request.current?.abort()
    visible.current = false; failed.current = false
    if (!el || !url) return
    observer.current = new IntersectionObserver(entries => {
      const entered = entries[0]?.isIntersecting ?? false
      if (entered === visible.current) return
      visible.current = entered
      if (entered) load()
      else { request.current?.abort(); setPreview({ src: '', failed: failed.current }) }
    }, { root: el.closest('[data-picker-scroll]'), rootMargin: '0px 0px 120px 0px' })
    observer.current.observe(el)
  }, [url, load])
  const retry = useCallback(() => { failed.current = false; setPreview({ src: '', failed: false }); load() }, [load])
  const onError = useCallback(() => { cache.remove(`${url}:${version}`); failed.current = true; setPreview({ src: '', failed: true }) }, [cache, url, version])
  useEffect(() => () => { observer.current?.disconnect(); request.current?.abort() }, [])
  return { setElement, src: preview.src, failed: preview.failed, retry, onError }
}

import { useCallback, useRef, useState } from 'react'
import { mediaPosterUrl } from '../../../utils/mediaPreview'

export function useLazyMedia(url: string) {
  const media = useRef<HTMLMediaElement | null>(null)
  const [active, setActive] = useState('')
  const [error, setError] = useState('')
  const setMediaEl = useCallback((element: HTMLMediaElement | null) => {
    if (media.current && media.current !== element) { media.current.pause();media.current.removeAttribute('src');media.current.load() }
    media.current = element
  }, [])
  async function play() {
    const element = media.current
    if (!element) return
    setError('')
    if (element.getAttribute('src') !== url) element.src = url
    try { await element.play(); setActive(url) } catch { setError('暂时无法播放，请重试') }
  }
  function failed() { setError('暂时无法播放，请重试');setActive('') }
  return { setMediaEl, active: active === url, error, play, failed, poster: mediaPosterUrl(url) }
}

import { useCallback, useRef, useState } from 'react'
import { mediaPosterUrl } from '../../../utils/mediaPreview'
import { claimMediaPlayback, releaseMediaPlayback } from '../../../utils/mediaPlayback'
import { usePreviewSource } from '../../../hooks/usePreviewSource'

export function useLazyMedia(url: string, video = true) {
  const media = useRef<HTMLMediaElement | null>(null)
  const [active, setActive] = useState('')
  const [error, setError] = useState('')
  const poster = usePreviewSource(video ? mediaPosterUrl(url) : undefined)
  const setMediaEl = useCallback((element: HTMLMediaElement | null) => {
    if (media.current && media.current !== element) { media.current.pause();releaseMediaPlayback(media.current);media.current.removeAttribute('src');media.current.load() }
    media.current = element
  }, [])
  async function play() {
    const element = media.current
    if (!element) return
    setError('')
    if (element.getAttribute('src') !== url) element.src = url
    try { await element.play();if(media.current === element) setActive(url) }
    catch(reason) { if(media.current === element && !(reason instanceof DOMException && reason.name === 'AbortError')) setError('暂时无法播放，请重试') }
  }
  function onPlay() { if(media.current) claimMediaPlayback(media.current) }
  function onPause() { if(media.current) releaseMediaPlayback(media.current) }
  function failed() { onPause();setError('暂时无法播放，请重试');setActive('') }
  return { setMediaEl, active: active === url, error, play, onPlay, onPause, failed, poster }
}

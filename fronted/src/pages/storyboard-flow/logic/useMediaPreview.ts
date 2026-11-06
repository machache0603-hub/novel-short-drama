import { pauseCanvasVideo } from './canvasVideoPlayback'
import { useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import type { NodeMedia } from './types'
import { mediaDisplaySource } from './canvasMedia'

// 调用方按媒体 URL 设置 key，换文件时自然重置加载状态。
export function useMediaPreview(onNaturalSize: ((width: number, height: number) => void) | undefined, retryImage: boolean, media: NodeMedia, canvasPreview = false) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [originalFallback, setOriginalFallback] = useState(false)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(retryTimer.current) } }, [])
  const imageUrl = originalFallback ? media.url : mediaDisplaySource(media, canvasPreview)
  const imageSource = attempt ? `${imageUrl}${imageUrl.includes('?') ? '&' : '?'}previewRetry=${attempt}` : imageUrl
  function onReady() { clearTimeout(retryTimer.current); setStatus('ready') }
  async function onImageLoad(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget
    try {
      await image.decode()
      if (!alive.current || !image.isConnected) return
      onNaturalSize?.(image.naturalWidth, image.naturalHeight)
      onReady()
    } catch { if (alive.current && image.isConnected) onError() }
  }
  function onError() {
    // Unsupported preview formats or a temporary thumbnail failure must not hide a saved original.
    // Try the original once, then retain the existing bounded-delay display retry behavior.
    if (!originalFallback && imageUrl !== media.url) {
      setOriginalFallback(true)
      setStatus('loading')
      return
    }
    setStatus('error')
    if (!retryImage) return
    clearTimeout(retryTimer.current)
    retryTimer.current = setTimeout(() => {
      if (!alive.current) return
      setStatus('loading')
      setAttempt(previous => previous + 1)
    }, Math.min(30000, 3000 * (attempt + 1)))
  }
  function onVideoMetadata(event: SyntheticEvent<HTMLVideoElement>) {
    // 请求首帧，不自动播放整段视频。
    const video = event.currentTarget
    if (video.currentTime === 0 && Number.isFinite(video.duration) && video.duration > 0.01) video.currentTime = 0.01
  }
  return { status, imageSource, onReady, onImageLoad, onError, onVideoMetadata, onMediaPlay: pauseCanvasVideo }
}

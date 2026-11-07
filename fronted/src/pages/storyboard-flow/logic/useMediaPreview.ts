import { useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import type { NodeMedia } from './types'
import { imagePreviewUrl, mediaPosterUrl } from '../../../utils/mediaPreview'
import { useAdaptivePreview } from '../../../hooks/useAdaptivePreview'
import { usePreviewSource } from '../../../hooks/usePreviewSource'

// 调用方按媒体 URL 设置 key，换文件时自然重置加载状态。
export function useMediaPreview(onNaturalSize: ((width: number, height: number) => void) | undefined, retryImage: boolean, media: NodeMedia, canvasPreview = false, loadPreview = true) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const { size, setPreviewEl } = useAdaptivePreview(canvasPreview)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(retryTimer.current) } }, [])
  const imageUrl = media.kind === 'video' ? mediaPosterUrl(media.url, media.assetId, size) : imagePreviewUrl(media.url, media.assetId, size)
  const requestedSource = attempt && imageUrl ? `${imageUrl}${imageUrl.includes('?') ? '&' : '?'}previewRetry=${attempt}` : imageUrl
  const imageSource = usePreviewSource(media.kind === 'audio' || !loadPreview ? undefined : requestedSource, onError)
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
    setStatus('error')
    if (!retryImage || attempt >= 2) return
    clearTimeout(retryTimer.current)
    retryTimer.current = setTimeout(() => {
      if (!alive.current) return
      setStatus('loading')
      setAttempt(previous => previous + 1)
    }, Math.min(30000, 3000 * (attempt + 1)))
  }
  return { status, imageSource, onReady, onImageLoad, onError, setPreviewEl }
}

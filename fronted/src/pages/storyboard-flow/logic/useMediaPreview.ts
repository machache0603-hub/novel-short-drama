import { useEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import type { NodeMedia } from './types'
import { imagePreviewUrl, mediaPosterUrl } from '../../../utils/mediaPreview'
import { useAdaptivePreview } from '../../../hooks/useAdaptivePreview'
import { useDecodedCanvasPreview } from './useDecodedCanvasPreview'
import { mediaCacheOwner } from '../../../utils/mediaCache'
import type { NodeBox } from './graph'

// 调用方按媒体 URL 设置 key，换文件时自然重置加载状态。
export function useMediaPreview(onNaturalSize: ((width: number, height: number) => void) | undefined, retryImage: boolean, media: NodeMedia, canvasPreview = false, loadPreview = true, canvasBox?: NodeBox, canvasOverview = false) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const adaptive = canvasPreview && /^\/api\/(?:admin\/users\/\d+\/view\/)?assets\/[^/]+\/preview(?:\?|$)/.test(imagePreviewUrl(media.url, media.assetId) ?? '')
  const { size, setPreviewEl, onPreviewReady, queuePreview } = useAdaptivePreview(adaptive, false, canvasBox ? {
    x: canvasBox.x, y: canvasBox.y, width: canvasBox.width ?? 236, height: canvasBox.height ?? 133,
    resource: `${mediaCacheOwner() ?? 'view'}:${media.url}`,
    suspended: canvasOverview,
  } : undefined)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(retryTimer.current) } }, [])
  const requestedSize = canvasOverview ? 256 : size
  const imageUrl = media.kind === 'video' ? mediaPosterUrl(media.url, media.assetId, requestedSize) : imagePreviewUrl(media.url, media.assetId, requestedSize)
  const requestedSource = attempt && imageUrl ? `${imageUrl}${imageUrl.includes('?') ? '&' : '?'}previewRetry=${attempt}` : imageUrl
  const imageSource = useDecodedCanvasPreview(media.kind === 'audio' || !loadPreview ? undefined : requestedSource, canvasPreview, onError, onPreviewSettled, adaptive && canvasBox ? queuePreview : undefined)
  function onPreviewSettled(url: string) { onPreviewReady(Number(new URLSearchParams(url.split('?')[1]).get('size'))) }
  function onReady() { clearTimeout(retryTimer.current); setStatus('ready'); onPreviewReady() }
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
    onPreviewReady()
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

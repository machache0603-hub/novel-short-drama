import { useState } from 'react'
import type { SyntheticEvent } from 'react'

// 调用方按媒体 URL 设置 key，换文件时自然重置加载状态。
export function useMediaPreview(onNaturalSize?: (width: number, height: number) => void) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  function onReady() { setStatus('ready') }
  function onImageLoad(event: SyntheticEvent<HTMLImageElement>) {
    onNaturalSize?.(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
    onReady()
  }
  function onError() { setStatus('error') }
  function onVideoMetadata(event: SyntheticEvent<HTMLVideoElement>) {
    // 请求首帧，不自动播放整段视频；播放控件只在查看窗口显示。
    const video = event.currentTarget
    if (video.currentTime === 0 && Number.isFinite(video.duration) && video.duration > 0.01) video.currentTime = 0.01
  }
  return { status, onReady, onImageLoad, onError, onVideoMetadata }
}

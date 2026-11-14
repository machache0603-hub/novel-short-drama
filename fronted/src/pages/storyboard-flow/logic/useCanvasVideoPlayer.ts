import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, SyntheticEvent } from 'react'
import { claimCanvasVideo, releaseCanvasVideo, videoTime } from './canvasVideoPlayback'
import { mediaPosterUrl } from '../../../utils/mediaPreview'
import type { NodeMedia } from './types'
import { mediaCacheOwner } from '../../../utils/mediaCache'
import { usePreviewSource } from '../../../hooks/usePreviewSource'
import { useMediaPreview } from './useMediaPreview'
import type { NodeBox } from './graph'

export function stopVideoControlEvent(event: SyntheticEvent) { event.stopPropagation() }

export function useCanvasVideoPlayer(media: NodeMedia, canvasBox?: NodeBox) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [muted, setMuted] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [error, setError] = useState('')
  const ordinaryPoster = usePreviewSource(canvasBox ? undefined : mediaPosterUrl(media.url, media.assetId))
  const preview = useMediaPreview(undefined, false, media, !!canvasBox, !!canvasBox, canvasBox)
  const poster = canvasBox ? preview.imageSource : ordinaryPoster
  const setPreviewEl = preview.setPreviewEl

  useEffect(() => {
    const onInfo = (event: MessageEvent) => {
      const info = event.data
      if (info?.type === 'media-info' && info.owner === mediaCacheOwner() && info.assetId === media.assetId && Number.isFinite(info.duration) && info.duration > 0) setDuration(info.duration)
    }
    navigator.serviceWorker?.addEventListener('message', onInfo)
    return () => navigator.serviceWorker?.removeEventListener('message', onInfo)
  }, [media.assetId])

  const onFullscreenChange = useCallback(() => {
    setFullscreen(document.fullscreenElement === frameRef.current)
  }, [])
  const setFrameEl = useCallback((el: HTMLDivElement | null) => {
    frameRef.current?.removeEventListener('fullscreenchange', onFullscreenChange)
    frameRef.current = el
    el?.addEventListener('fullscreenchange', onFullscreenChange)
  }, [onFullscreenChange])
  const setVideoEl = useCallback((el: HTMLVideoElement | null) => {
    const previous = videoRef.current
    if (previous && previous !== el) { previous.pause(); previous.removeAttribute('src'); previous.load(); releaseCanvasVideo(previous) }
    videoRef.current = el
    setPreviewEl(el)
  }, [setPreviewEl])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const pauseHidden = () => { if (document.hidden) video.pause() }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => !entry.isIntersecting) && !document.fullscreenElement) video.pause()
    }, { root: video.closest('[data-canvas-connecting]') })
    observer.observe(video)
    document.addEventListener('visibilitychange', pauseHidden)
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', pauseHidden); video.pause(); releaseCanvasVideo(video) }
  }, [])

  async function togglePlayback() {
    const video = videoRef.current
    if (!video) return
    setError('')
    if (!video.paused && !video.ended) { video.pause(); return }
    if (video.ended) video.currentTime = 0
    if (!video.getAttribute('src')) video.src = media.url
    try { await video.play() }
    catch (reason) {
      if (videoRef.current === video && !(reason instanceof DOMException && reason.name === 'AbortError')) {
        setWaiting(false)
        setError('视频暂时无法播放，请稍后重试。')
      }
    }
  }
  function onPlay(event: SyntheticEvent<HTMLVideoElement>) {
    claimCanvasVideo(event.currentTarget)
    setPlaying(true)
    setError('')
  }
  function onPause(event: SyntheticEvent<HTMLVideoElement>) {
    releaseCanvasVideo(event.currentTarget)
    setPlaying(false)
    setWaiting(false)
  }
  function onMetadata(event: SyntheticEvent<HTMLVideoElement>) {
    const video = event.currentTarget
    setDuration(Number.isFinite(video.duration) ? Math.max(0, video.duration) : 0)
    setLoaded(Number.isFinite(video.duration) && video.duration > 0)
  }
  function onTimeUpdate(event: SyntheticEvent<HTMLVideoElement>) { setCurrentTime(event.currentTarget.currentTime) }
  function onReady() { setWaiting(false) }
  function onWaiting() { if (!videoRef.current?.paused) setWaiting(true) }
  function onError() { if (videoRef.current) releaseCanvasVideo(videoRef.current); setPlaying(false); setWaiting(false); setError('视频加载失败，请刷新后重试。') }
  function onVolumeChange(event: SyntheticEvent<HTMLVideoElement>) { setMuted(event.currentTarget.muted || event.currentTarget.volume === 0) }
  function toggleMute() {
    const video = videoRef.current
    if (video) { if (video.volume === 0) video.volume = 1; video.muted = !muted }
  }
  function seek(event: ChangeEvent<HTMLInputElement>) {
    const video = videoRef.current
    const value = Number(event.currentTarget.value)
    if (!video || !Number.isFinite(value) || duration <= 0) return
    video.currentTime = Math.max(0, Math.min(duration, value))
    setCurrentTime(video.currentTime)
  }
  async function toggleFullscreen() {
    const frame = frameRef.current
    if (!frame) return
    try {
      if (document.fullscreenElement === frame) await document.exitFullscreen()
      else await frame.requestFullscreen()
    } catch { if (frameRef.current === frame) setError('当前浏览器暂时无法全屏，可通过右键查看视频。') }
  }
  function onFrameMouseDown(event: SyntheticEvent) { if (fullscreen) event.stopPropagation() }

  const time = videoTime(currentTime), totalTime = videoTime(duration)
  return {
    poster,
    setFrameEl, setVideoEl, playing, waiting, muted, fullscreen, error, duration, canSeek: loaded && duration > 0,
    progress: Math.min(duration, Math.max(0, currentTime)), time, totalTime,
    timeDescription: `${time} / ${totalTime}`, togglePlayback, toggleMute, toggleFullscreen, seek,
    onPlay, onPause, onMetadata, onTimeUpdate, onReady, onWaiting, onError, onVolumeChange, onFrameMouseDown,
  }
}

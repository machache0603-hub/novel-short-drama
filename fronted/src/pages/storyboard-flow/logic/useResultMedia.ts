import { claimMediaPlayback, releaseMediaPlayback } from '../../../utils/mediaPlayback'
import { useCallback, useRef, useState } from 'react'

export function useResultMedia(url = '') {
  const media = useRef<HTMLVideoElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [error, setError] = useState('')
  const setVideoEl = useCallback((el: HTMLVideoElement | null) => { if(media.current && media.current!==el){media.current.pause();releaseMediaPlayback(media.current);media.current.removeAttribute('src');media.current.load()} media.current = el }, [])
  async function play() { setError(''); try { if (media.current && !media.current.getAttribute('src')) media.current.src = url; if (media.current?.paused) await media.current.play(); else media.current?.pause() } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) setError('暂时无法播放，请重试或下载查看') } }
  function toggleMuted() { if (media.current) { media.current.muted = !media.current.muted; setMuted(media.current.muted) } }
  function sync() { if (media.current) { setTime(media.current.currentTime || 0); setDuration(Number.isFinite(media.current.duration) ? media.current.duration : 0); setPlaying(!media.current.paused); setMuted(media.current.muted) } }
  function seek(value: string) { if (media.current && duration) { media.current.currentTime = Number(value); sync() } }
  function onPlay() { if(media.current) claimMediaPlayback(media.current);sync() }
  function failed() { setError('媒体加载失败，请重试或下载查看') }
  return { setVideoEl, playing, muted, time, duration, timeLabel: `${clock(time)} / ${clock(duration)}`, error, play, toggleMuted, sync, seek, failed, onPlay }
}
function clock(value: number) { const seconds = Math.floor(value); return `${Math.floor(seconds / 60).toString().padStart(2,'0')}:${(seconds % 60).toString().padStart(2,'0')}` }

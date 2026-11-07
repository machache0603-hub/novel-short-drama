import { useLazyMedia } from './logic/useLazyMedia'
import styles from './styles/lazyMedia.module.css'
interface Props { url: string; kind?: 'audio' | 'video'; label?: string; className?: string; muted?: boolean }
export default function LazyMedia({ url, kind = 'video', label = '媒体', className = '', muted = false }: Props) {
  const { setMediaEl, active, error, play, onPlay, onPause, failed, poster } = useLazyMedia(url, kind === 'video')
  return <div className={`${styles.frame} ${className}`} data-lazy-media={kind}>
    {kind === 'audio' ? <audio ref={setMediaEl} controls={active} preload="none" onPlay={onPlay} onPause={onPause} onEnded={onPause} onError={failed} aria-label={label} /> : <video ref={setMediaEl} poster={poster} controls={active} playsInline muted={muted} preload="none" onPlay={onPlay} onPause={onPause} onEnded={onPause} onError={failed} aria-label={label} />}
    {!active && <button className={styles.start} onClick={play} aria-label={`播放${label}`}>▶ <span>播放{kind === 'audio' ? '音频' : '视频'}</span></button>}
    {error && <span className={styles.error} role="status">{error}</span>}
  </div>
}

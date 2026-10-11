import type { NodeMedia } from '../logic/types'
import { useMediaPreview } from '../logic/useMediaPreview'
import styles from '../styles/mediaPreview.module.css'

interface Props { media: NodeMedia; controls?: boolean; fit?: 'contain' | 'cover'; onNaturalSize?: (width: number, height: number) => void }

export default function MediaPreview({ media, controls = false, fit = 'contain', onNaturalSize }: Props) {
  const { status, onReady, onImageLoad, onError, onVideoMetadata } = useMediaPreview(onNaturalSize)
  return (
    <div className={`${styles.frame} ${fit === 'cover' ? styles.cover : ''}`} data-media-kind={media.kind} data-status={status}>
      {status !== 'error' && (media.kind === 'audio' ? (
        <div className={styles.audio}><span aria-hidden="true">♫</span>{controls ? <audio src={media.url} controls preload="metadata" aria-label={media.name} onLoadedMetadata={onReady} onError={onError} /> : <><span>{media.name}</span><small>双击播放音频</small></>}</div>
      ) : media.kind === 'video' ? (
        <video className={styles.media} src={media.url} aria-label={media.name} controls={controls} muted={!controls} playsInline preload="metadata" onLoadedMetadata={onVideoMetadata} onLoadedData={onReady} onError={onError} draggable={false} />
      ) : (
        <img className={styles.media} src={media.url} alt={media.name} loading="lazy" decoding="async" onLoad={onImageLoad} onError={onError} draggable={false} />
      ))}
      {status === 'loading' && media.kind !== 'audio' && <span className={styles.message}>媒体加载中…</span>}
      {status === 'error' && <span className={styles.message} role="status">媒体加载失败，请检查文件或重新添加</span>}
      {media.kind === 'video' && !controls && status === 'ready' && <span className={styles.videoMark} aria-hidden="true">▶</span>}
    </div>
  )
}

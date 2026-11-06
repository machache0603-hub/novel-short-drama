import type { NodeMedia } from '../logic/types'
import { useMediaPreview } from '../logic/useMediaPreview'
import styles from '../styles/mediaPreview.module.css'

interface Props { media: NodeMedia; controls?: boolean; canvasPreview?: boolean; fit?: 'contain' | 'cover'; onNaturalSize?: (width: number, height: number) => void; hideStatus?: boolean; retryImage?: boolean }

export default function MediaPreview({ media, controls = false, canvasPreview = false, fit = 'contain', onNaturalSize, hideStatus = false, retryImage = false }: Props) {
  const { status, imageSource, onReady, onImageLoad, onError, onVideoMetadata, onMediaPlay } = useMediaPreview(onNaturalSize, retryImage, media, canvasPreview)
  return (
    <div className={`${styles.frame} ${fit === 'cover' ? styles.cover : ''}`} data-media-kind={media.kind} data-status={status}>
      {status !== 'error' && (media.kind === 'audio' ? (
        <div className={styles.audio}><span aria-hidden="true">♫</span>{controls ? <audio onPlay={onMediaPlay} src={media.url} controls controlsList="nodownload" preload="metadata" aria-label={media.name} onLoadedMetadata={onReady} onError={onError} /> : <><span>{media.name}</span><small>双击播放音频</small></>}</div>
      ) : media.kind === 'video' ? (
        <video onPlay={onMediaPlay} className={styles.media} src={media.url} aria-label={media.name} controls={controls} controlsList="nodownload" muted={!controls} playsInline preload="metadata" onLoadedMetadata={onVideoMetadata} onLoadedData={onReady} onError={onError} draggable={false} />
      ) : (
        <img className={styles.media} src={imageSource} alt={media.name} loading="lazy" decoding="async" onLoad={onImageLoad} onError={onError} draggable={false} />
      ))}
      {!hideStatus && status === 'loading' && media.kind !== 'audio' && <span className={styles.message}>媒体加载中…</span>}
      {status === 'error' && (!hideStatus || retryImage) && <span className={styles.message} data-retrying={retryImage || undefined} role="status">{retryImage ? '正在重试显示…' : '媒体加载失败，请检查文件或重新添加'}</span>}
      {media.kind === 'video' && !controls && status === 'ready' && <span className={styles.videoMark} aria-hidden="true">▶</span>}
    </div>
  )
}

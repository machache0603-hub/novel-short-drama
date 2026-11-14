import type { NodeMedia } from '../logic/types'
import { useMediaPreview } from '../logic/useMediaPreview'
import styles from '../styles/mediaPreview.module.css'
import LazyMedia from '../../../components/LazyMedia'
import type { NodeBox } from '../logic/graph'

interface Props { media: NodeMedia; controls?: boolean; canvasPreview?: boolean; canvasOverview?: boolean; canvasBox?: NodeBox; fit?: 'contain' | 'cover'; onNaturalSize?: (width: number, height: number) => void; hideStatus?: boolean; retryImage?: boolean }

export default function MediaPreview({ media, controls = false, canvasPreview = false, canvasBox, canvasOverview = false, fit = 'contain', onNaturalSize, hideStatus = false, retryImage = false }: Props) {
  const { status, imageSource, onImageLoad, onError, setPreviewEl } = useMediaPreview(onNaturalSize, retryImage, media, canvasPreview, !controls || media.kind === 'image', canvasBox, canvasOverview)
  return (
    <div className={`${styles.frame} ${fit === 'cover' ? styles.cover : ''}`} data-media-kind={media.kind} data-status={status}>
      {status !== 'error' && (media.kind === 'audio' ? (
        <div className={styles.audio}><span aria-hidden="true">♫</span>{controls ? <LazyMedia key={media.url} url={media.url} kind="audio" label={media.name} /> : <><span>{media.name}</span><small>双击播放音频</small></>}</div>
      ) : media.kind === 'video' ? (
        controls ? <LazyMedia key={media.url} url={media.url} label={media.name} /> : !canvasPreview && !imageSource ? <span>视频 · 点击查看</span> : <img ref={setPreviewEl} className={styles.media} src={imageSource} alt={media.name} loading={canvasPreview ? 'eager' : 'lazy'} decoding="async" onLoad={onImageLoad} onError={onError} draggable={false} />
      ) : (
        <img ref={setPreviewEl} className={styles.media} src={imageSource} alt={media.name} loading={canvasPreview ? 'eager' : 'lazy'} decoding="async" onLoad={onImageLoad} onError={onError} draggable={false} />
      ))}
      {!hideStatus && !controls && imageSource && status === 'loading' && media.kind !== 'audio' && <span className={styles.message}>预览加载中…</span>}
      {status === 'error' && (!hideStatus || retryImage) && <span className={styles.message} role="status">预览暂不可用，可打开原件查看</span>}
      {media.kind === 'video' && !controls && status === 'ready' && <span className={styles.videoMark} aria-hidden="true">▶</span>}
    </div>
  )
}

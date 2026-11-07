import type { AssetsController } from '../logic/useAssets'
import { KIND_TEXT, fmtSize } from '../logic/types'
import styles from '../styles/lightbox.module.css'
import LazyMedia from '../../../components/LazyMedia'
import { useOriginalImagePreview } from '../../../hooks/useOriginalImagePreview'

interface AssetLightboxProps {
  as: AssetsController
}

export default function AssetLightbox({ as }: AssetLightboxProps) {
  const it = as.lbItem
  const { source, setPreviewEl, canViewOriginal, original, viewOriginal } = useOriginalImagePreview(it?.kind === 'img' ? it.url : undefined)
  if (!it) return null
  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="资产预览" onClick={(e) => e.target === e.currentTarget && as.closeLightbox()}>
      <div className={styles.top}>
        <span className={styles.name}>{it.name}</span>
        <span className={styles.meta}>
          {KIND_TEXT[it.kind]} · {fmtSize(it.size)} · {as.lbIndex + 1}/{as.totalShown}
        </span>
        {canViewOriginal && <button className={styles.original} onClick={viewOriginal} disabled={original}>{original ? '当前原图' : '查看原图'}</button>}
        <button className={styles.close} aria-label="关闭预览" onClick={as.closeLightbox}>
          ✕
        </button>
      </div>
      <div className={styles.stage}>
        <button className={`${styles.nav} ${styles.prev}`} aria-label="上一个" onClick={() => as.stepLightbox(-1)}>
          ‹
        </button>
        {it.kind === 'img' && it.url ? (
          <img ref={setPreviewEl} className={styles.media} src={source} alt={it.name} decoding="async" draggable={false} />
        ) : it.kind === 'video' && it.url ? (
          <LazyMedia key={it.url} className={styles.media} url={it.url} label={it.name} />
        ) : it.kind === 'audio' && it.url ? (
          <div className={styles.audioBox}>
            <svg width="260" height="90" viewBox="0 0 72 30" fill="#dfe7e9" aria-hidden="true">
              {[4, 10, 18, 26, 14, 22, 8, 28, 16, 24, 10, 18, 6, 14, 22, 12].map((h, i) => (
                <rect key={i} x={i * 4.5} y={(30 - h) / 2} width="3" height={h} rx="1.5" />
              ))}
            </svg>
            <LazyMedia key={it.url} url={it.url} kind="audio" label={it.name} />
          </div>
        ) : (
          <div className={styles.docBox}>
            该类型暂不支持预览
            <button className={styles.docBtn} onClick={() => as.download(as.lbItem)}>
              下载文件
            </button>
          </div>
        )}
        <button className={`${styles.nav} ${styles.next}`} aria-label="下一个" onClick={() => as.stepLightbox(1)}>
          ›
        </button>
      </div>
    </div>
  )
}

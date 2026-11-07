import type { CanvasDownloadBusy } from '../logic/canvasSaveFile'
import type { NodeView } from '../logic/types'
import { useMediaViewer } from '../logic/useMediaViewer'
import type { CanvasSaveHandler } from '../logic/canvasSaveFile'
import MediaPreview from './MediaPreview'
import DownloadBadge from './DownloadBadge'
import LocalMediaLink from '../../../components/LocalMediaLink'
import styles from '../styles/mediaViewer.module.css'

interface Props { node: NodeView; onClose: () => void; onEdit: () => void; onDownload: CanvasSaveHandler; downloadBusy?: CanvasDownloadBusy }

export default function MediaViewer({ node, onClose, onEdit, onDownload, downloadBusy }: Props) {
  const { active, original, viewOriginal, setPreviewEl, imageSource, position, total, previous, next, setDialogEl, onCancel, onBackdropClick, onKeyDown } = useMediaViewer(node.mediaItems, onClose)
  return (
    <dialog className={`${styles.dialog} ${active?.kind === 'image' ? styles.imageDialog : ''}`} ref={setDialogEl} aria-label={`查看媒体 ${node.title}`} aria-modal="true" onCancel={onCancel} onClick={onBackdropClick} onKeyDown={onKeyDown}>
      {active?.kind === 'image' ? <>
        <DownloadBadge assetId={active.assetId} placement="viewer" />
        <img ref={setPreviewEl} className={styles.fullImage} src={imageSource} alt={active.name} decoding="async" draggable={false} />
        <button className={styles.originalImage} onClick={viewOriginal} disabled={original}>{original ? '当前原图' : '查看原图'}</button>
        <button className={styles.saveImage} onClick={() => onDownload(active)} disabled={downloadBusy?.(active.assetId)} aria-label="图片另存为">另存为…</button>
        <div className={styles.localImage}><LocalMediaLink assetId={active.assetId} /></div>
        <button className={styles.closeImage} onClick={onClose} aria-label="关闭媒体预览" autoFocus>✕</button>
        {total > 1 && <nav className={styles.imageNavigation} aria-label="图片切换"><button onClick={previous} disabled={position <= 1} aria-label="查看上一项">上一项</button><span>{position} / {total}</span><button onClick={next} disabled={position >= total} aria-label="查看下一项">下一项</button></nav>}
      </> : <div className={styles.content}>
        <header className={styles.head}>
          <strong>{node.title}</strong>
          {active && <button onClick={() => onDownload(active)} disabled={downloadBusy?.(active.assetId)} aria-label="素材另存为">另存为…</button>}
          {active && <LocalMediaLink assetId={active.assetId} />}
          {!(node.imageDisplayOnly || node.mediaDisplayOnly) && <button onClick={onEdit}>编辑</button>}
          <button onClick={onClose} aria-label="关闭媒体预览" autoFocus>✕</button>
        </header>
        <div className={styles.stage}>
          {active ? <MediaPreview key={active.url} media={active} controls /> : <span>暂无可预览的媒体，请编辑任务添加文件。</span>}
        </div>
        <footer className={styles.foot}>
          <span title={active?.name}>{active?.name}</span>
          {total > 1 && <>
            <button onClick={previous} disabled={position <= 1} aria-label="查看上一项">上一项</button>
            <small>{position} / {total}</small>
            <button onClick={next} disabled={position >= total} aria-label="查看下一项">下一项</button>
          </>}
        </footer>
      </div>}
    </dialog>
  )
}

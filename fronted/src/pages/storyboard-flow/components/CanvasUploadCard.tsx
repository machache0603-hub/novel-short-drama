import type { CanvasUploadDrag, CanvasUploadPreview } from '../logic/useCanvasUploads'
import { useCanvasUploadCard } from '../logic/useCanvasUploadCard'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/canvasUploadCard.module.css'

interface Props {
  upload: CanvasUploadPreview
  busy: boolean
  drag?: CanvasUploadDrag
  onRetry: (batchId: string) => void
  onCancel: (batchId: string) => void
  onDismiss: (batchId: string) => void
}

export default function CanvasUploadCard({ upload, busy, drag, onRetry, onCancel, onDismiss }: Props) {
  const { setCardEl, onImageLoad, onMouseDown, stopPointer, stopContextMenu, statusLabel, canRetry } = useCanvasUploadCard(upload, drag)
  return (
    <div className={styles.card} data-canvas-upload={upload.id} data-upload-status={upload.status} ref={setCardEl} onMouseDown={onMouseDown} onDoubleClick={stopPointer} onContextMenu={stopContextMenu}>
      <div className={styles.label}><FlowIcon name={upload.kind === 'video' ? 'shot' : upload.kind === 'audio' ? 'audio' : 'image'} /><span title={upload.name}>{upload.name}</span></div>
      <div className={`${styles.preview} ${upload.status === 'failed' ? styles.failed : ''}`} aria-busy={upload.status === 'uploading'}>
        {upload.url ? <img className={styles.image} src={upload.url} alt={upload.name} draggable={false} onLoad={onImageLoad} /> : <div className={styles.empty}><FlowIcon name={upload.kind === 'video' ? 'shot' : 'audio'} /></div>}
        <div className={styles.status} role="status">
          {upload.status === 'uploading' && <span className={styles.spinner} aria-hidden="true" />}
          <span>{statusLabel}</span>
          {upload.status === 'uploading' && <button type="button" aria-label={upload.batchSize > 1 ? '取消上传本批素材' : `取消上传${upload.name}`} onClick={() => onCancel(upload.batchId)}>{upload.batchSize > 1 ? '取消本批' : '取消'}</button>}
        </div>
      </div>
      {canRetry && <div className={styles.error}>
        <p title={upload.error}>{upload.error}</p>
        <div className={styles.actions}>
          <button type="button" disabled={busy} onClick={() => onRetry(upload.batchId)}>{upload.batchSize > 1 ? '重试本批' : '重新上传'}</button>
          <button type="button" onClick={() => onDismiss(upload.batchId)}>{upload.batchSize > 1 ? '移除本批' : '移除'}</button>
        </div>
      </div>}
    </div>
  )
}

import type { CanvasDownloads } from '../logic/useCanvasDownloads'
import { createPortal } from 'react-dom'
import styles from '../styles/canvasSaveStatus.module.css'

interface Props { downloads: CanvasDownloads }
export default function CanvasSaveStatus({ downloads }: Props) {
  const { setDialogEl, setStatusEl } = downloads
  return <>
    {downloads.tasks.length > 0 && !downloads.fallback && createPortal(<div ref={setStatusEl} popover="manual" className={styles.status} aria-label="画布下载任务" onKeyDown={downloads.onKeyDown}>
      <header><strong>下载任务</strong><span>{downloads.activeCount > 0 ? `${downloads.activeCount} 项进行中` : '下载结果'}</span></header>
      <div className={styles.tasks}>{downloads.tasks.map(task => <div key={task.id} className={styles.task} data-download-asset={task.assetId} data-download-kind={task.kind} role={task.kind === 'error' ? 'alert' : 'status'}><span>{task.message}</span><button type="button" onClick={() => downloads.cancel(task.id)} aria-label={task.active ? '取消保存' : '关闭保存提示'}>{task.active ? '取消' : '×'}</button></div>)}</div>
    </div>, downloads.statusHost ?? document.body)}
    {downloads.fallback && <dialog data-canvas-save-dialog ref={setDialogEl} className={styles.dialog} aria-label="素材另存为" onCancel={downloads.onCancel} onKeyDown={downloads.onKeyDown}>
      <form onSubmit={downloads.confirmFallback}>
        <header><h2>素材另存为</h2><button type="button" onClick={downloads.cancelFallback} aria-label="关闭另存为">×</button></header>
        <label>文件名<input autoFocus value={downloads.filename} onChange={event => downloads.setFilename(event.target.value)} maxLength={200} /></label>
        <p>此浏览器不支持选择保存位置。可以修改文件名，保存位置由浏览器下载设置决定。文件格式保持不变。</p>
        {downloads.fallbackError && <p className={styles.error} role="alert">{downloads.fallbackError}</p>}
        <footer><button type="button" onClick={downloads.cancelFallback}>取消</button><button type="submit">下载文件</button></footer>
      </form>
    </dialog>}
  </>
}

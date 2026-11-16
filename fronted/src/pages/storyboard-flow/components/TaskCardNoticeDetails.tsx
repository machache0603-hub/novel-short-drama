import { createPortal } from 'react-dom'
import type { TaskNoticeDetails } from '../logic/canvasUploadNotice'
import { useFlowDialog } from '../logic/useFlowDialog'
import theme from '../styles/referencePickerTheme.module.css'
import styles from '../styles/taskCardDetails.module.css'
import { useTaskCardDetailsDialog } from '../logic/useTaskCardNoticeDetails'

export function TaskNoticeDetailsDialog({ details, onClose }: { details: TaskNoticeDetails; onClose: () => void }) {
  const { setDialogEl, onKeyDown, onOverlay } = useFlowDialog(onClose)
  return createPortal(<div className={`${theme.surface} ${styles.overlay}`} onPointerDown={event => event.stopPropagation()} onMouseDown={event => { event.stopPropagation(); onOverlay(event) }} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-label={details.title} ref={setDialogEl} tabIndex={-1} onKeyDown={onKeyDown}>
      <header><h2>{details.title}</h2><button type="button" className={styles.close} aria-label="关闭详情" onClick={onClose}>×</button></header>
      <div className={`${theme.scroll} ${styles.content}`}>{details.lines.map((line, index) => <p key={index}>{line}</p>)}</div>
      <footer><button type="button" className={styles.button} onClick={onClose}>关闭</button></footer>
    </section>
  </div>, document.body)
}

export default function TaskCardNoticeDetails({ details }: { details: TaskNoticeDetails }) {
  const { open, show, close } = useTaskCardDetailsDialog()
  return <>
    <button type="button" onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); show() }}>查看详情</button>
    {open && <TaskNoticeDetailsDialog details={details} onClose={close} />}
  </>
}

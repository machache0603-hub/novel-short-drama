import type { FlowController } from '../logic/useStoryboardFlow'
import { useFlowDialog } from '../logic/useFlowDialog'
import styles from '../styles/workflowDialog.module.css'
import leaveStyles from '../styles/canvasLeaveDialog.module.css'

export default function DeleteRunningDialog({ flow }: { flow: FlowController }) {
  const pending = flow.deleteConfirm
  const { setDialogEl, onKeyDown } = useFlowDialog(flow.cancelDelete)
  if (!pending) return null
  return <div className={styles.overlay}><section className={styles.dialog} ref={setDialogEl} tabIndex={-1} onKeyDown={onKeyDown} role="dialog" aria-modal="true" aria-label="确认删除运行中的任务">
    <header><h2>任务正在生成，删除会同时停止</h2></header>
    <div className={styles.content}>
      <p>{pending.summary}</p>
      <p>删除后将停止生成：尚未提交的直接取消；已提交的结束本站等待，费用按停止规则处理，豆包网页中已提交的生成不会撤回。结果不会再回到画布。</p>
    </div>
    <footer className={leaveStyles.actions}>
      <button className={styles.button} onClick={flow.cancelDelete}>取消</button>
      <button className={`${styles.button} ${styles.primary}`} onClick={flow.confirmDelete}>{pending.multi ? '删除并停止' : '删除任务块并停止'}</button>
    </footer>
  </section></div>
}

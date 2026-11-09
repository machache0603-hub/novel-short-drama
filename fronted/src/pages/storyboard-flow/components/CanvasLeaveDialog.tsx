import type { FlowController } from '../logic/useStoryboardFlow'
import { useFlowDialog } from '../logic/useFlowDialog'
import styles from '../styles/workflowDialog.module.css'
import leaveStyles from '../styles/canvasLeaveDialog.module.css'

export default function CanvasLeaveDialog({ flow }: { flow: FlowController }) {
  const leave = flow.canvasLeave
  const { setDialogEl, onKeyDown } = useFlowDialog(leave.phase === 'confirm' ? leave.back : leave.cancel)
  const busy = leave.phase === 'saving' || leave.phase === 'leaving'
  const confirm = leave.phase === 'confirm'
  return <div className={styles.overlay}><section className={styles.dialog} ref={setDialogEl} tabIndex={-1} onKeyDown={onKeyDown} role="dialog" aria-modal="true" aria-label={confirm ? '确认放弃修改' : '切换前保存'}>
    <header><h2>{confirm ? '确认放弃未保存的修改？' : busy ? '正在保存并切换…' : '修改尚未保存'}</h2></header>
    <div className={styles.content}><p>{confirm ? `画布「${flow.wfName}」的未保存修改将丢失。此操作不能撤销。` : busy ? '请稍候，保存完成后继续。' : flow.unsavedReason}</p></div>
    {!busy && <footer className={leaveStyles.actions}>{confirm ? <>
      <button className={styles.button} onClick={leave.back}>返回</button>
      <button className={styles.button} onClick={leave.discard}>确认放弃并切换</button>
    </> : <>
      <button className={styles.button} onClick={leave.cancel}>留在当前画布</button>
      <button className={styles.button} onClick={leave.askDiscard}>放弃修改并切换</button>
      <button className={`${styles.button} ${styles.primary}`} onClick={leave.retry}>重试保存</button>
    </>}</footer>}
  </section></div>
}

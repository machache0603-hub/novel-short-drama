import type { useCanvasRetryChoice } from '../logic/useCanvasRetryChoice'
import { useFlowDialog } from '../logic/useFlowDialog'
import styles from '../styles/workflowDialog.module.css'
import retryStyles from '../styles/canvasRetryDialog.module.css'

export default function CanvasRetryDialog({ ui }: { ui: ReturnType<typeof useCanvasRetryChoice> }) {
  const { onOverlay, setDialogEl, onKeyDown } = useFlowDialog(ui.close)
  const choice = ui.choice
  if (!choice) return null
  return <div className={styles.overlay} onMouseDown={onOverlay}><section className={`${styles.dialog} ${retryStyles.dialog}`} ref={setDialogEl} tabIndex={-1} onKeyDown={onKeyDown} role="dialog" aria-modal="true" aria-label="选择视频重试方式">
    <header><h2>选择视频重试方式</h2></header>
    <div className={styles.content}>
      <p>原任务审核未通过，请先检查提示词及参考素材；如有异议，请向原平台反馈。</p>
      <div className={retryStyles.option}><h3>原节点重试</h3><p>沿用原会话、原视频节点、原提示词及已上传素材。会再次提交生成，可能消耗上游次数，也可能再次审核失败。当前编辑的修改不会用于这次重试。</p>
        <p role="status">{choice.loading ? '正在核对原任务…' : choice.error || choice.status?.reason || (choice.status?.runId ? '已创建过重试，将查看同一次任务。' : '原会话仍保留。提交前会再次核对原节点与剩余许可。')}</p>
        <button className={`${styles.button} ${styles.primary}`} disabled={choice.loading || !choice.status?.available} onClick={ui.retry}>原节点重试</button>
      </div>
      <div className={retryStyles.option}><h3>重新生成</h3><p>使用当前提示词、参数和素材，新建生成任务；参考素材会重新上传。</p><button className={styles.button} onClick={ui.regenerate}>重新生成</button></div>
    </div>
    <footer><button className={styles.button} onClick={ui.close}>取消</button></footer>
  </section></div>
}

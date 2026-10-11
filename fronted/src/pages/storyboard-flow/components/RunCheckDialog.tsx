import type { RunCheck } from '../logic/runPreflight'
import { useFlowDialog } from '../logic/useFlowDialog'
import styles from '../styles/workflowDialog.module.css'
interface Props { check: RunCheck; onClose: () => void; onRefresh: () => void; onRun: () => void; onLocate: (id: string) => void; running: boolean }
export default function RunCheckDialog({ check, onClose, onRefresh, onRun, onLocate, running }: Props) {
  const { setDialogEl, onKeyDown, onOverlay } = useFlowDialog(onClose)
  return <div className={styles.overlay} onMouseDown={onOverlay}><section className={styles.dialog} role="dialog" aria-modal="true" aria-label="运行前检查" tabIndex={-1} ref={setDialogEl} onKeyDown={onKeyDown}>
    <header><div><span className={styles.eyebrow}>运行准备</span><h2>运行前检查</h2></div><button className={styles.close} aria-label="关闭运行前检查" onClick={onClose}>×</button></header>
    <div className={styles.content}><p>本次范围：{check.intent.from ? check.intent.mode === 'single' ? '仅当前任务' : '当前任务及下游' : '整个工作流'} · {check.count} 个任务{check.videoCount > 0 && `，其中 ${check.videoCount} 个视频任务`}</p>
      <div className={styles.checkSummary} data-valid={!check.issues.length}>{check.issues.length ? `发现 ${check.issues.length} 项需要处理的问题` : '检查通过，可以开始运行'}</div>
      {check.feedback && <p className={styles.hint} role="status" aria-live="polite">{check.feedback}</p>}
      {check.issues.length > 0 ? <ul className={styles.issues}>{check.issues.map((issue, i) => <li key={`${issue.nodeId}-${i}`}><div><span className={styles.badge}>{issue.category}</span><strong>{issue.title}</strong><p>{issue.message}</p></div>{issue.nodeId && <button className={styles.button} onClick={() => onLocate(issue.nodeId)}>定位任务</button>}</li>)}</ul> : <p className={styles.hint}>已检查连线、模型配置、参考图、参数和执行范围所需的上游状态。生成时仍可能遇到服务商或网络错误。</p>}
    </div>
    <footer><button className={styles.button} onClick={onRefresh} disabled={check.refreshing}>{check.refreshing ? '检查中…' : '重新检查'}</button><button className={`${styles.button} ${styles.primary}`} disabled={!!check.issues.length || running || check.refreshing} onClick={onRun}>{running ? '运行中…' : `运行 ${check.count} 个任务`}</button></footer>
  </section></div>
}

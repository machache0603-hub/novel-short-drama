import type { ChangeRecordView } from '../logic/preview'
import AgentIcon from './AgentIcons'
import styles from '../styles/agent.module.css'

interface Props { record: ChangeRecordView; busy: boolean; onUndo: (callId: string) => void; onRepreview: (reason: string) => void }

// 历史里的画布修改记录：改了什么、是否已应用（已应用 / 已取消 / 未应用及原因 / 已撤销）。
// 最近一次已应用的修改仍可直接撤销，其他已应用的修改请在画布上按 Ctrl+Z（画布撤销只允许撤最近一步）。
export default function AgentChangeRecord({ record, busy, onUndo, onRepreview }: Props) {
  const { summary } = record, shown = summary.items.slice(0, 5)
  return <section className={styles.record} data-state={record.state} aria-label="画布修改记录">
    <header className={styles.previewHead}>
      <strong>画布修改</strong>
      <span className={styles.previewState}>{record.status}</span>
    </header>
    <div className={styles.previewCounts}>
      {summary.counts.add > 0 && <span data-kind="add">新增 {summary.counts.add}</span>}
      {summary.counts.change > 0 && <span data-kind="change">修改 {summary.counts.change}</span>}
      {summary.counts.remove > 0 && <span data-kind="remove">删除 {summary.counts.remove}</span>}
    </div>
    {shown.length > 0 && <ol className={styles.previewList}>{shown.map((item, index) => <li key={index} data-kind={item.kind}><b>{item.title}</b></li>)}{summary.items.length > shown.length && <li data-kind="view"><b>等 {summary.items.length} 项</b></li>}</ol>}
    {record.undoable && <div className={styles.previewDone}><span><AgentIcon name="check" />已应用到画布</span><button type="button" onClick={() => onUndo(record.callId)}><AgentIcon name="undo" />撤销</button></div>}
    {!record.undoable && record.state === 'applied' && <p className={styles.recordHint}>如需撤销，请在画布上按 Ctrl+Z</p>}
    {record.state === 'failed' && !busy && <div className={styles.previewDone} data-failed="true"><span><AgentIcon name="alert" />没有改动画布</span><button type="button" onClick={() => onRepreview(record.failure)}><AgentIcon name="retry" />让助手重新预览</button></div>}
  </section>
}

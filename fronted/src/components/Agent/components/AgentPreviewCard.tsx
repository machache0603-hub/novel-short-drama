import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import styles from '../styles/agent.module.css'

type PreviewView = AgentSession['previews'][number]

interface Props { view: PreviewView; canLocate: boolean; onDecide: (callId: string, apply: boolean) => void; onUndo: (callId: string) => void; onHover: (ids: string[] | null) => void; onLocate: (ids: string[]) => void }

// 画布修改预览：按新增 / 修改 / 删除分色，确认后才应用，应用后可整组撤销。
// 鼠标停在卡片上（或键盘聚焦其中按钮）时描边涉及的已有任务；“在画布上定位”只移动视图。
export default function AgentPreviewCard({ view, canLocate, onDecide, onUndo, onHover, onLocate }: Props) {
  const { card, summary, targets } = view
  return <section className={styles.preview} data-status={card.status} aria-label="操作预览" onMouseEnter={() => onHover(targets)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(targets)} onBlur={() => onHover(null)}>
    <header className={styles.previewHead}>
      <strong>操作预览</strong>
      <span className={styles.previewState}>{view.status}</span>
    </header>
    <div className={styles.previewCounts}>
      {summary.counts.add > 0 && <span data-kind="add">新增 {summary.counts.add}</span>}
      {summary.counts.change > 0 && <span data-kind="change">修改 {summary.counts.change}</span>}
      {summary.counts.remove > 0 && <span data-kind="remove">删除 {summary.counts.remove}</span>}
    </div>
    {canLocate && targets.length > 0 && card.status !== 'expired' && card.status !== 'cancelled' && <button type="button" className={styles.locate} onClick={() => onLocate(targets)} title="移动画布视图到涉及的任务，不改变选中和内容"><AgentIcon name="locate" />在画布上定位（{targets.length} 个任务）</button>}
    <ol className={styles.previewList}>{summary.items.map((item, index) => <li key={index} data-kind={item.kind}><b>{item.title}</b>{item.detail && <span>{item.detail}</span>}</li>)}</ol>
    {card.status === 'preview' && <div className={styles.previewActions}>
      <button type="button" className={styles.secondary} onClick={() => onDecide(card.call.id, false)}>取消</button>
      <button type="button" className={card.secondConfirm ? styles.danger : styles.primary} onClick={() => onDecide(card.call.id, true)}>{card.secondConfirm ? `确认删除 ${card.preview?.destructiveCount} 个任务并应用` : '应用'}</button>
    </div>}
    {card.status === 'applied' && card.undoId && <div className={styles.previewDone}><span><AgentIcon name="check" />已应用到画布</span><button type="button" onClick={() => onUndo(card.call.id)}><AgentIcon name="undo" />撤销</button></div>}
  </section>
}

import type { ThreadBilling } from '../logic/useThreadBilling'
import AgentIcon from './AgentIcons'
import styles from '../styles/billing.module.css'

// 本次对话的费用明细（只读）：逐次模型调用在对话中记入的金额、钱包当前状态与诊断发现；可复制费用问题反馈模板。
export default function AgentBilling({ ui }: { ui: ThreadBilling }) {
  if (!ui.open) return null
  return <div className={styles.overlay} role="dialog" aria-label="费用明细" aria-modal="true">
    <header className={styles.head}>
      <strong>费用明细</strong>
      <button type="button" className={styles.close} onClick={ui.hide} aria-label="关闭费用明细"><AgentIcon name="close" /></button>
    </header>
    <p className={styles.hint}>金额以钱包为准；待核对是暂时保留的预留，不是已扣费用。明细不包含提示词和对话内容。</p>
    {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
    {ui.loading ? <p className={styles.empty}>正在读取…</p> : !ui.error && <div className={styles.body}>
      {ui.summary.map(line => <p key={line} className={styles.summary}>{line}</p>)}
      {ui.issues.map(issue => <p key={issue} className={styles.issue}>{issue}</p>)}
      {!ui.rows.length && <p className={styles.empty}>{ui.untracked ? '本对话的回答产生于记录调用编号之前，只能核对对话总额。' : '本对话还没有模型调用。'}</p>}
      <ol className={styles.calls}>{ui.rows.map(row => <li key={row.key}>
        <p className={styles.callTitle}><strong>{row.title}</strong><span>{row.time}</span></p>
        <dl>
          <dt>模型</dt><dd>{row.model}</dd>
          <dt>对话记入</dt><dd>{row.recorded}</dd>
          <dt>钱包</dt><dd>{row.wallet}</dd>
          <dt>用量</dt><dd>{row.usage}</dd>
          <dt>编号</dt><dd className={styles.ids}>{row.ids}</dd>
        </dl>
        {row.issues.map(issue => <p key={issue} className={styles.issue}>{issue}</p>)}
      </li>)}</ol>
    </div>}
    <footer className={styles.foot}>
      <button type="button" onClick={ui.copyTemplate} disabled={ui.loading || !!ui.error}>{ui.copied ? '已复制' : '复制费用问题反馈模板'}</button>
    </footer>
  </div>
}

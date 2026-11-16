import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import styles from '../styles/agent.module.css'

// 已保存的对话列表：浮动窗口左侧常驻，停靠和手机上在标题下拉里显示。
export default function AgentThreads({ ui }: { ui: AgentSession }) {
  if (!ui.threads) return <p className={styles.historyEmpty}>正在读取对话…</p>
  if (!ui.threads.length) return <p className={styles.historyEmpty}>还没有保存的对话</p>
  return <div className={styles.historyList}>{ui.threads.map(thread => <div key={thread.id} className={styles.historyRow} data-current={thread.id === ui.thread?.id}>
    <button type="button" className={styles.historyItem} onClick={() => void ui.openThread(thread.id)} disabled={ui.busy} title={thread.title}><AgentIcon name="chat" /><span>{thread.title || '未命名对话'}</span></button>
    <button type="button" className={styles.historyDelete} onClick={() => void ui.removeThread(thread.id)} disabled={ui.busy} aria-label={`删除对话 ${thread.title}`} title="删除对话"><AgentIcon name="trash" /></button>
  </div>)}</div>
}

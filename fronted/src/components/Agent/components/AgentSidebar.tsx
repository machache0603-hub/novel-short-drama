import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import AgentThreads from './AgentThreads'
import styles from '../styles/agent.module.css'

// 浮动窗口左栏：新对话与最近对话；面板变窄（停靠、手机）时隐藏，改用标题下拉。
export default function AgentSidebar({ ui }: { ui: AgentSession }) {
  return <nav className={styles.sidebar} aria-label="对话列表">
    <button type="button" className={styles.sideNew} onClick={ui.reset} disabled={ui.busy}><AgentIcon name="plus" />新对话</button>
    <small className={styles.sideLabel}>最近对话</small>
    <AgentThreads ui={ui} />
  </nav>
}

import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import AgentThreads from './AgentThreads'
import styles from '../styles/agent.module.css'

// 左栏占满面板高度（桌面对话应用式）：顶部为收起按钮与助手名称（浮动时可按住拖动窗口），下面是新对话、搜索与最近对话；
// 面板变窄（停靠、手机）时隐藏，改用标题下拉。
export default function AgentSidebar({ ui }: { ui: AgentSession }) {
  return <nav className={styles.sidebar} aria-label="对话列表">
    <div className={styles.sideTop} onPointerDown={ui.startDrag} data-drag-handle={!ui.docked}>
      <button type="button" className={styles.iconButton} onClick={ui.toggleSidebar} aria-label="隐藏对话列表" aria-pressed="true" title="隐藏对话列表"><AgentIcon name="sidebar" /></button>
      <span className={styles.brand}><span className={styles.titleMark}><AgentIcon name="spark" /></span>智能助手</span>
    </div>
    <button type="button" className={styles.sideNew} onClick={ui.reset} disabled={ui.busy}><AgentIcon name="plus" />新对话</button>
    <AgentThreads ui={ui} />
  </nav>
}

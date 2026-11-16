import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import styles from '../styles/agent.module.css'

// 头部：标题即对话历史入口；右侧为新对话、停靠/浮动、更多和收起。
export default function AgentHeader({ ui }: { ui: AgentSession }) {
  return <header className={styles.header}>
    <div className={styles.titleArea} data-agent-history>
      <button type="button" className={styles.titleButton} onClick={ui.toggleHistory} disabled={ui.busy} aria-label="对话历史" aria-expanded={ui.historyOpen} title="对话历史">
        <span className={styles.titleMark}><AgentIcon name="spark" /></span>
        <span className={styles.titleText}><strong>智能助手</strong><small>{ui.threadTitle}</small></span>
        <AgentIcon name="chevron" className={styles.titleChevron} />
      </button>
      {ui.threads && <div className={styles.history} role="dialog" aria-label="对话历史">
        <button type="button" className={styles.historyNew} onClick={ui.reset}><AgentIcon name="plus" />新对话</button>
        {ui.threads.length ? <div className={styles.historyList}>{ui.threads.map(thread => <div key={thread.id} className={styles.historyRow} data-current={thread.id === ui.thread?.id}>
          <button type="button" className={styles.historyItem} onClick={() => void ui.openThread(thread.id)} title={thread.title}><AgentIcon name="history" /><span>{thread.title || '未命名对话'}</span></button>
          <button type="button" className={styles.historyDelete} onClick={() => void ui.removeThread(thread.id)} aria-label={`删除对话 ${thread.title}`} title="删除对话"><AgentIcon name="trash" /></button>
        </div>)}</div> : <p className={styles.historyEmpty}>还没有保存的对话</p>}
      </div>}
    </div>
    <div className={styles.headerActions}>
      <button type="button" className={styles.iconButton} onClick={ui.reset} disabled={ui.busy} aria-label="新对话" title="新对话"><AgentIcon name="plus" /></button>
      <button type="button" className={`${styles.iconButton} ${styles.dockButton}`} onClick={() => ui.setDocked(!ui.docked)} aria-label={ui.docked ? '浮动' : '停靠'} title={ui.docked ? '改为浮动面板' : '停靠到右侧'}><AgentIcon name={ui.docked ? 'float' : 'dock'} /></button>
      <div className={styles.more} data-agent-menu>
        <button type="button" className={styles.iconButton} onClick={() => ui.setMenuOpen(!ui.menuOpen)} aria-label="助手更多选项" aria-expanded={ui.menuOpen} title="更多"><AgentIcon name="more" /></button>
        {ui.menuOpen && <div className={styles.moreMenu}>
          <button type="button" onClick={ui.launcherHidden ? ui.showLauncher : ui.hideLauncher}>{ui.launcherHidden ? '显示悬浮按钮' : '隐藏悬浮按钮'}</button>
          <small>隐藏后仍可用 Ctrl / ⌘ + J 打开</small>
        </div>}
      </div>
      <button type="button" className={styles.iconButton} onClick={ui.close} aria-label="收起助手" title="收起（Esc）"><AgentIcon name="minimize" /></button>
    </div>
  </header>
}

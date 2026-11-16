import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import AgentThreads from './AgentThreads'
import styles from '../styles/agent.module.css'

// 头部：浮动时按住空白处拖动窗口；窄面板时标题即对话历史入口。右侧为新对话、停靠/浮动、更多和收起。
export default function AgentHeader({ ui }: { ui: AgentSession }) {
  return <header className={styles.header} onPointerDown={ui.startDrag} data-drag-handle={!ui.docked}>
    <div className={styles.titleArea} data-agent-history>
      <div className={styles.titleStatic}>
        <span className={styles.titleMark}><AgentIcon name="spark" /></span>
        <strong>智能助手</strong>
        <small title={ui.threadTitle}>{ui.threadTitle}</small>
      </div>
      <button type="button" className={styles.titleButton} onClick={ui.toggleHistory} disabled={ui.busy} aria-label="对话历史" aria-expanded={ui.historyOpen} title="对话历史">
        <span className={styles.titleMark}><AgentIcon name="spark" /></span>
        <span className={styles.titleText}><strong>智能助手</strong><small>{ui.threadTitle}</small></span>
        <AgentIcon name="chevron" className={styles.titleChevron} />
      </button>
      {ui.historyOpen && <div className={styles.history} role="dialog" aria-label="对话历史">
        <button type="button" className={styles.historyNew} onClick={ui.reset}><AgentIcon name="plus" />新对话</button>
        <AgentThreads ui={ui} />
      </div>}
    </div>
    <div className={styles.headerActions}>
      <button type="button" className={`${styles.iconButton} ${styles.headerNew}`} onClick={ui.reset} disabled={ui.busy} aria-label="新对话" title="新对话"><AgentIcon name="plus" /></button>
      <button type="button" className={`${styles.iconButton} ${styles.dockButton}`} onClick={() => ui.setDocked(!ui.docked)} aria-label={ui.docked ? '浮动' : '停靠'} title={ui.docked ? '改为浮动窗口' : '停靠到右侧（覆盖在画布上，不挤占画布）'}><AgentIcon name={ui.docked ? 'float' : 'dock'} /></button>
      <div className={styles.more} data-agent-menu>
        <button type="button" className={styles.iconButton} onClick={() => ui.setMenuOpen(!ui.menuOpen)} aria-label="助手更多选项" aria-expanded={ui.menuOpen} title="更多"><AgentIcon name="more" /></button>
        {ui.menuOpen && <div className={styles.moreMenu}>
          {!ui.docked && <div className={styles.floatOnly}>
            <div className={styles.ratioRow} role="group" aria-label="窗口比例"><span>窗口比例</span>{ui.ratios.map(ratio => <button type="button" key={ratio} aria-pressed={ui.ratio === ratio} onClick={() => ui.setRatio(ratio)}>{ratio}</button>)}</div>
            <button type="button" onClick={ui.resetPlace}>恢复默认位置和大小</button>
            <hr />
          </div>}
          <button type="button" onClick={ui.launcherHidden ? ui.showLauncher : ui.hideLauncher}>{ui.launcherHidden ? '显示悬浮按钮' : '隐藏悬浮按钮'}</button>
          <small>隐藏后仍可用 Ctrl / ⌘ + J 打开</small>
        </div>}
      </div>
      <button type="button" className={styles.iconButton} onClick={ui.close} aria-label="收起助手" title="收起（Esc）"><AgentIcon name="minimize" /></button>
    </div>
  </header>
}

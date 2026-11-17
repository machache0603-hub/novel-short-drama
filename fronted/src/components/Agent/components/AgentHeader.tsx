import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import AgentThreads from './AgentThreads'
import styles from '../styles/agent.module.css'

// 头部（位于对话区上方，左栏另有自己的顶栏）：左栏隐藏时最左侧为显示对话列表；浮动时按住空白处拖动窗口（键盘用户 Tab 到“移动窗口”后用方向键）；窄面板时标题即对话历史入口。右侧为新对话、停靠/浮动、更多和收起。
export default function AgentHeader({ ui }: { ui: AgentSession }) {
  return <header className={styles.header} onPointerDown={ui.startDrag} data-drag-handle={!ui.docked}>
    {!ui.docked && <button type="button" className={styles.moveKey} onKeyDown={ui.moveByKey} aria-label="移动窗口（方向键，Shift 加大步长）">方向键移动窗口 · Shift 加大步长</button>}
    {!ui.sidebarOpen && <button type="button" className={`${styles.iconButton} ${styles.sideToggle}`} onClick={ui.toggleSidebar} aria-label="显示对话列表" aria-pressed="false" title="显示对话列表"><AgentIcon name="sidebar" /></button>}
    <div className={styles.titleArea} data-agent-history>
      <div className={styles.titleStatic}><strong title={ui.threadTitle}>{ui.threadTitle}</strong></div>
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
      {ui.showBilling
        ? <button type="button" className={styles.costChip} data-warn={ui.costWarn} onClick={ui.openBilling} aria-label={ui.costLabel} title={`${ui.costLabel}（点击查看费用明细）`}>{ui.costShort}</button>
        : <span className={styles.costChip} data-warn={ui.costWarn} title={ui.costLabel}>{ui.costShort}</span>}
      <button type="button" className={`${styles.iconButton} ${styles.headerNew}`} onClick={ui.reset} disabled={ui.busy} aria-label="新对话" title="新对话"><AgentIcon name="plus" /></button>
      <button type="button" className={`${styles.iconButton} ${styles.dockButton}`} onClick={() => ui.setDocked(!ui.docked)} aria-label={ui.docked ? '浮动' : '停靠'} title={ui.docked ? '改为浮动窗口' : '停靠到右侧（覆盖在画布上，不挤占画布）'}><AgentIcon name={ui.docked ? 'float' : 'dock'} /></button>
      <div className={styles.more} data-agent-menu>
        <button type="button" className={styles.iconButton} onClick={() => ui.setMenuOpen(!ui.menuOpen)} aria-label="助手更多选项" aria-expanded={ui.menuOpen} title="更多"><AgentIcon name="more" /></button>
        {ui.menuOpen && <div className={styles.moreMenu}>
          {ui.showBilling && <><button type="button" onClick={ui.openBilling}><AgentIcon name="wallet" />费用明细</button><hr /></>}
          {!ui.docked && <div className={styles.floatOnly}>
            <button type="button" onClick={ui.resetPlace}><AgentIcon name="retry" />恢复默认位置和大小</button>
            <hr />
          </div>}
          {ui.account.available && <><button type="button" onClick={ui.openSettings}><AgentIcon name="settings" />设置</button><hr /></>}
          <button type="button" onClick={ui.launcherHidden ? ui.showLauncher : ui.hideLauncher}><AgentIcon name="spark" />{ui.launcherHidden ? '显示悬浮按钮' : '隐藏悬浮按钮'}</button>
          <small>隐藏后仍可用 Ctrl / ⌘ + J 打开</small>
        </div>}
      </div>
      <button type="button" className={styles.iconButton} onClick={ui.close} aria-label="收起助手" title="收起（Esc）"><AgentIcon name="minimize" /></button>
    </div>
  </header>
}

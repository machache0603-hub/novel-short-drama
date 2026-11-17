import { useAgentSession } from './logic/useAgentSession'
import type { AgentRegistration } from './logic/types'
import { AgentSurface, AgentMessages } from './components/AgentSurface'
import AgentHeader from './components/AgentHeader'
import AgentSidebar from './components/AgentSidebar'
import AgentConversation from './components/AgentConversation'
import AgentComposer from './components/AgentComposer'
import AgentNoticeBar from './components/AgentNoticeBar'
import AgentMyModels from './components/AgentMyModels'
import AgentBilling from './components/AgentBilling'
import AgentAccount from './components/AgentAccount'
import AgentAccountPanel from './components/AgentAccountPanel'
import WalletPanel from '../Wallet/components/WalletPanel'
import AgentIcon from './components/AgentIcons'
import styles from './styles/agent.module.css'

interface Props { registration: AgentRegistration }
// 浮动时为可拖动、四边四角可调大小的窗口（左侧对话列表可隐藏、可拖动调宽，右侧对话），停靠时是覆盖在画布右侧的面板；两种方式都不挤占画布。
export default function Agent({ registration }: Props) {
  const ui = useAgentSession(registration)
  return <div className={styles.root}>
    {!ui.launcherHidden && <button type="button" className={`${styles.launcher} ${registration.raised ? styles.raised : ''} ${ui.busy ? styles.busy : ''}`} data-canvas-chrome="true" data-open={ui.opened} onClick={ui.toggle} aria-label="智能助手（Ctrl+J）" title="智能助手（Ctrl / ⌘ + J）" aria-expanded={ui.opened}><AgentIcon name="spark" />{ui.pendingConfirmation && <span className={styles.dot} />}</button>}
    {ui.opened && <AgentSurface setEl={ui.setPanel} onKey={ui.onPanelKey} className={styles.panel} mode={ui.docked ? 'docked' : 'floating'} sidebar={ui.sidebarOpen}>
      <div className={styles.workspace} inert={!!ui.account.page || ui.account.wallet.open}>
      <AgentHeader ui={ui} />
      <div className={styles.body}>
        {ui.sidebarOpen && <AgentSidebar ui={ui} />}
        {ui.sidebarOpen && <div className={styles.sideResize} role="separator" aria-orientation="vertical" aria-label="调整对话列表宽度（左右方向键，双击恢复）" aria-valuenow={ui.sidebar.width} aria-valuemin={ui.sidebar.min} aria-valuemax={ui.sidebar.max} tabIndex={0} title="拖动调整对话列表宽度，双击恢复默认" onPointerDown={ui.resizeSidebar} onKeyDown={ui.sidebarByKey} onDoubleClick={ui.resetSidebarWidth} />}
        <div className={styles.main}>
          <div className={styles.messagesWrap}>
            <AgentMessages setEl={ui.setMessages} className={styles.messages} busy={ui.busy} onScroll={ui.onMessagesScroll}><div className={styles.thread}><AgentConversation ui={ui} /></div></AgentMessages>
            {ui.showJump && <button type="button" className={styles.jump} onClick={ui.jumpToLatest} aria-label="回到最新"><AgentIcon name="down" />回到最新</button>}
          </div>
          <AgentNoticeBar ui={ui} />
          {registration.readOnlyReason && <small className={styles.notice}>{registration.readOnlyReason}</small>}
          <AgentComposer ui={ui} label={registration.label} readOnlyReason={registration.readOnlyReason} />
          <footer className={styles.footer}><span data-warn={ui.costWarn}>{ui.costLabel}</span><span data-warn={ui.hintWarn} aria-live="polite">{ui.composerHint}</span></footer>
        </div>
        <AgentAccount ui={ui.account} sidebar={ui.sidebarOpen} />
      </div>
      </div>
      <AgentMyModels ui={ui.myModels} />
      <AgentBilling ui={ui.billing} />
      <AgentAccountPanel ui={ui} />
      <WalletPanel ui={ui.account.wallet} />
      {ui.edges.map(edge => <div key={edge} className={styles.edge} data-edge={edge} onPointerDown={event => ui.resize(event, edge)} aria-hidden="true" />)}
      {ui.docked
        ? <button type="button" className={styles.dockResize} onPointerDown={event => ui.resize(event, 'w')} onKeyDown={ui.resizeByKey} aria-label="调整助手宽度（左右方向键）" title="拖动调整宽度" />
        : <button type="button" className={styles.grip} onPointerDown={event => ui.resize(event, 'se')} onKeyDown={ui.resizeByKey} aria-label="调整窗口大小（方向键，Shift 加大步长）" title="拖动四边、四角或此处调整大小"><AgentIcon name="grip" /></button>}
    </AgentSurface>}
  </div>
}

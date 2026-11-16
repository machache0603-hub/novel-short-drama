import { useAgentSession } from './logic/useAgentSession'
import type { AgentRegistration } from './logic/types'
import { AgentSurface, AgentMessages } from './components/AgentSurface'
import AgentHeader from './components/AgentHeader'
import AgentSidebar from './components/AgentSidebar'
import AgentConversation from './components/AgentConversation'
import AgentComposer from './components/AgentComposer'
import AgentIcon from './components/AgentIcons'
import styles from './styles/agent.module.css'

interface Props { registration: AgentRegistration }
// 浮动时为可拖动、四边四角可调大小的窗口（左侧对话列表、右侧对话），停靠时是覆盖在画布右侧的面板；两种方式都不挤占画布。
export default function Agent({ registration }: Props) {
  const ui = useAgentSession(registration)
  return <div className={styles.root}>
    {!ui.launcherHidden && <button type="button" className={`${styles.launcher} ${registration.raised ? styles.raised : ''} ${ui.busy ? styles.busy : ''}`} data-canvas-chrome="true" data-open={ui.opened} onClick={ui.toggle} aria-label="智能助手（Ctrl+J）" title="智能助手（Ctrl / ⌘ + J）" aria-expanded={ui.opened}><AgentIcon name="spark" />{ui.pendingConfirmation && <span className={styles.dot} />}</button>}
    {ui.opened && <AgentSurface setEl={ui.setPanel} onKey={ui.onPanelKey} className={styles.panel} mode={ui.docked ? 'docked' : 'floating'}>
      <AgentHeader ui={ui} />
      <div className={styles.body}>
        <AgentSidebar ui={ui} />
        <div className={styles.main}>
          <AgentMessages setEl={ui.setMessages} className={styles.messages} busy={ui.busy}><div className={styles.thread}><AgentConversation ui={ui} /></div></AgentMessages>
          {ui.error && <div className={styles.error} role="alert"><span>{ui.error}</span>{!ui.busy && <button type="button" onClick={ui.continueTurn}>继续</button>}</div>}
          {registration.readOnlyReason && <small className={styles.notice}>{registration.readOnlyReason}</small>}
          <AgentComposer ui={ui} label={registration.label} readOnlyReason={registration.readOnlyReason} />
          <footer className={styles.footer}><span>{ui.costLabel}</span><span>{ui.noBalance ? '余额不足' : 'Enter 发送 · Shift+Enter 换行 · @ 引用任务'}</span></footer>
        </div>
      </div>
      {ui.edges.map(edge => <div key={edge} className={styles.edge} data-edge={edge} onPointerDown={event => ui.resize(event, edge)} aria-hidden="true" />)}
      {ui.docked
        ? <button type="button" className={styles.dockResize} onPointerDown={event => ui.resize(event, 'w')} onKeyDown={ui.resizeByKey} aria-label="调整助手宽度（左右方向键）" title="拖动调整宽度" />
        : <button type="button" className={styles.grip} onPointerDown={event => ui.resize(event, 'se')} onKeyDown={ui.resizeByKey} aria-label="调整窗口大小（方向键，Shift 加大步长）" title="拖动四边、四角或此处调整大小"><AgentIcon name="grip" /></button>}
    </AgentSurface>}
  </div>
}

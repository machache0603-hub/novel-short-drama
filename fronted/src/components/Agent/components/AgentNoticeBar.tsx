import type { AgentSession } from '../logic/useAgentSession'
import AgentIcon from './AgentIcons'
import styles from '../styles/agent.module.css'

// 输入框上方的提示：其他画布的对话（只能查看）与错误 / 中断提示。
// “继续”只在本轮确实中断时出现；费用上限或画布不符时给“新建对话”；提示可以关闭。
export default function AgentNoticeBar({ ui }: { ui: AgentSession }) {
  return <>
    {ui.foreignInfo && <div className={styles.foreign} role="note" aria-label="其他画布的对话">
      <span>这个对话属于画布「{ui.foreignInfo.name}」，只能查看。</span>
      <span className={styles.noticeActions}>
        {ui.foreignInfo.canOpen && <button type="button" onClick={ui.openOriginCanvas}>打开原画布</button>}
        <button type="button" onClick={ui.reset} disabled={ui.busy}>在当前画布新建对话</button>
      </span>
    </div>}
    {ui.notice && <div className={styles.error} role="alert" data-kind={ui.notice.kind}>
      <span>{ui.notice.text}</span>
      <span className={styles.noticeActions}>
        {ui.noticeContinue && <button type="button" onClick={ui.continueTurn}>继续</button>}
        {ui.noticeNew && <button type="button" onClick={ui.reset}>新建对话</button>}
        {ui.noticeDismissible && <button type="button" className={styles.noticeClose} onClick={ui.dismissNotice} aria-label="关闭提示" title="关闭提示"><AgentIcon name="close" /></button>}
      </span>
    </div>}
  </>
}

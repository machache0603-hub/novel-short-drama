import type { AgentSession } from '../logic/useAgentSession'
import AgentText from './AgentText'
import AgentIcon from './AgentIcons'
import AgentPreviewCard from './AgentPreviewCard'
import AgentSteps from './AgentSteps'
import styles from '../styles/agent.module.css'

// 对话区：空状态示例、消息、读取步骤、修改预览与思考中状态。
export default function AgentConversation({ ui }: { ui: AgentSession }) {
  return <>
    {!ui.thread?.messages.length && !ui.busy && <div className={styles.empty}>
      <span className={styles.emptyMark}><AgentIcon name="spark" /></span>
      <h3>有什么可以帮你？</h3>
      <p>{ui.mode === 'operate' ? '描述要做的修改，助手会先给出预览，确认后才会改动画布。' : '询问画布用法、分析任务结构，或核对失败原因。'}</p>
      <div className={styles.examples}>{ui.examples.map(example => <button type="button" key={example} onClick={() => ui.setInput(example)}><span>{example}</span><AgentIcon name="send" /></button>)}</div>
    </div>}
    {ui.messageViews.map(({ message, steps }) => message.role === 'user'
      ? <article className={styles.userMessage} key={message.id} aria-label="你的消息"><AgentText text={message.content} /></article>
      : <article className={styles.assistantMessage} key={message.id} aria-label="助手回答">
        {steps.length > 0 && <AgentSteps steps={steps} openStep={ui.openStep} onToggle={ui.toggleStep} />}
        <AgentText text={message.content} />
        {message.status === 'interrupted' && <small className={styles.interrupted}>本轮已中断，不会自动重发</small>}
      </article>)}
    {(ui.steps.length > 0 || ui.answer || ui.previews.length > 0) && <article className={styles.assistantMessage} aria-label="助手回答" aria-busy={ui.busy}>
      {ui.steps.length > 0 && <AgentSteps steps={ui.steps} openStep={ui.openStep} onToggle={ui.toggleStep} />}
      {ui.answer && <AgentText text={ui.answer} />}
      {ui.previews.map(view => <AgentPreviewCard key={view.card.call.id} view={view} canLocate={ui.canLocate} onDecide={(id, apply) => void ui.decide(id, apply)} onUndo={ui.undo} onHover={ui.hoverPreview} onLocate={ui.locatePreview} />)}
    </article>}
    {ui.busy && !ui.answer && <p className={styles.thinking} role="status">{ui.pendingConfirmation ? '等待你确认操作' : <><i /><i /><i /><span>正在思考与处理…</span></>}</p>}
  </>
}

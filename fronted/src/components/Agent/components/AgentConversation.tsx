import type { AgentSession } from '../logic/useAgentSession'
import AgentText from './AgentText'
import AgentIcon from './AgentIcons'
import AgentPreviewCard from './AgentPreviewCard'
import AgentSteps from './AgentSteps'
import AgentCopyButton from './AgentCopyButton'
import styles from '../styles/agent.module.css'

function Previews({ ui, views }: { ui: AgentSession; views: AgentSession['previews'] }) {
  return <>{views.map(view => <AgentPreviewCard key={view.card.call.id} view={view} canLocate={ui.canLocate} onDecide={(id, apply) => void ui.decide(id, apply)} onUndo={ui.undo} onHover={ui.hoverPreview} onLocate={ui.locatePreview} />)}</>
}

// 对话区：空状态示例、消息行、合并后的中断提示、本轮实时区域与思考中状态。
// 用户消息按原文显示；助手回答按 Markdown 排版并可复制，步骤与预览排在其正文之后、最终回答之前。
export default function AgentConversation({ ui }: { ui: AgentSession }) {
  return <>
    {!ui.thread?.messages.length && !ui.busy && <div className={styles.empty}>
      <span className={styles.emptyMark}><AgentIcon name="spark" /></span>
      <h3>有什么可以帮你？</h3>
      <p>{ui.mode === 'operate' ? '描述要做的修改，助手会先给出预览，确认后才会改动画布。' : '询问画布用法、分析任务结构，或核对失败原因。'}</p>
      <div className={styles.examples}>{ui.examples.map(example => <button type="button" key={example} onClick={() => ui.setInput(example)}><span>{example}</span><AgentIcon name="send" /></button>)}</div>
    </div>}
    {ui.rows.map(row => row.kind === 'user'
      ? <article className={styles.userMessage} key={row.key} aria-label="你的消息"><p className={styles.userText}>{row.message.content}</p></article>
      : row.kind === 'continue'
        ? <p className={styles.continueRow} key={row.key}><AgentIcon name="retry" />继续上一轮{row.count > 1 && ` ×${row.count}`}</p>
        : row.kind === 'notice'
          ? <div className={styles.turnNotice} key={row.key} role="note" aria-label="本轮中断"><AgentIcon name="alert" /><div><p>{row.text}</p>{row.meta && <small>{row.meta}</small>}</div></div>
          : <article className={styles.assistantMessage} key={row.key} aria-label="助手回答">
            {row.hasText && <AgentText text={row.message.content} />}
            {row.steps.length > 0 && <AgentSteps steps={row.steps} openStep={ui.openStep} onToggle={ui.toggleStep} />}
            <Previews ui={ui} views={row.previews} />
            {row.interrupted && <small className={styles.interrupted}>本轮已中断，不会自动重发</small>}
            {row.hasText && <div className={styles.answerActions}><AgentCopyButton text={row.message.content} label="复制回答" className={styles.answerCopy} /></div>}
          </article>)}
    {(ui.steps.length > 0 || ui.answer || ui.previews.length > 0) && <article className={styles.assistantMessage} aria-label="助手回答" aria-busy={ui.busy}>
      {ui.steps.length > 0 && <AgentSteps steps={ui.steps} openStep={ui.openStep} onToggle={ui.toggleStep} />}
      {ui.answer && <AgentText text={ui.answer} />}
      <Previews ui={ui} views={ui.previews} />
    </article>}
    {ui.busy && !ui.answer && <p className={styles.thinking} role="status">{ui.pendingConfirmation ? '等待你确认操作' : <><i /><i /><i /><span>正在思考与处理…</span></>}</p>}
  </>
}

import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/taskInstr.module.css'
import VideoPromptDialog from './VideoPromptDialog'

interface TaskInstrDialogProps { flow: FlowController }

export default function TaskInstrDialog({ flow }: TaskInstrDialogProps) {
  const node = flow.instrNodeView
  if (!node || node.role === 'input') return null
  if (node.role === 'video') return <VideoPromptDialog key={node.id} flow={flow} node={node} />
  return (
    <div className={styles.overlay} onMouseDown={flow.onOverlayMouseDown} onClick={flow.onInstrOverlayClick}>
      <div className={styles.modal} data-agent-launcher-avoid="" role="dialog" aria-modal="true" aria-label="任务指令编辑器">
        <div className={styles.head}><h4>{node.title} · 指令</h4><button className={styles.close} aria-label="关闭" onClick={flow.closeInstrDialog}>✕</button></div>
        <p className={styles.desc}>设置此任务的背景信息并自定义 AI 的回复方式。内容会作为隐藏的项目上下文参与运行，不会出现在正文输入框或传给下游；指令只对当前任务生效。</p>
        <textarea
          className={styles.text}
          role="textbox"
          aria-label="任务指令"
          aria-multiline="true"
          data-placeholder="例如：始终使用简洁、专业的语气回答，并优先给出可执行步骤。"
          value={flow.instrNode?.instructions ?? ''}
          onChange={(event) => flow.updateInstructions(node.id, event.target.value)}
          placeholder="例如：始终使用简洁、专业的语气回答，并优先给出可执行步骤。"
        />
        <p className={styles.note}>可在指令中写角色、约束、输出格式和语气要求；它会作为本任务的初始化上下文。</p>
        <div className={styles.btns}><span className={styles.flex} /><button className={`${styles.btn} ${styles.primary}`} onClick={flow.closeInstrDialog}>完成</button></div>
      </div>
    </div>
  )
}

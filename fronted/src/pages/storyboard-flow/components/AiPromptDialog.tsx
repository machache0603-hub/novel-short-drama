import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/aiDialog.module.css'

interface AiPromptDialogProps {
  flow: FlowController
}

export default function AiPromptDialog({ flow }: AiPromptDialogProps) {
  const dialog = flow.aiDialog
  if (!dialog) return null
  const isNode = dialog.mode === 'node'
  return (
    <div
      className={styles.overlay}
      onMouseDown={flow.onOverlayMouseDown}
      onClick={flow.onAiOverlayClick}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="AI 提示框">
        <div className={styles.head}>
          <span className={styles.aiMark}>AI</span>
          <h4>{isNode ? 'AI 生成任务节点' : 'AI 润色提示词'}</h4>
          <button className={styles.close} aria-label="关闭" onClick={flow.aiClose}>
            ✕
          </button>
        </div>

        {!isNode && flow.aiNode && (
          <div className={styles.context}>
            <div className={styles.label}>目标节点:{flow.aiNode.title}</div>
            <div className={styles.origin}>{flow.aiNode.instr}</div>
          </div>
        )}

        <div className={styles.sec}>
          <div className={styles.label}>{isNode ? '描述你想要的任务' : '润色要求(可留空,默认优化为更明确、可执行)'}</div>
          <textarea
            className={styles.prompt}
            value={flow.aiPrompt}
            autoFocus
            placeholder={
              isNode
                ? '例如:把每集台词翻译成英文,保留说话人与情绪标签'
                : '例如:更简洁;补充输出格式要求;强调保持角色一致性'
            }
            onChange={(e) => flow.setAiPrompt(e.target.value)}
          />
        </div>

        {dialog.result && (
          <div className={styles.sec}>
            <div className={styles.label}>生成结果{isNode && dialog.result.title ? ` · ${dialog.result.title}` : ''}</div>
            <div className={styles.result}>{dialog.result.instr}</div>
          </div>
        )}

        <div className={styles.btns}>
          <button className={styles.btn} disabled={dialog.loading} onClick={flow.aiClose}>
            取消
          </button>
          <span className={styles.flex} />
          {dialog.result && (
            <button className={styles.btn} disabled={dialog.loading} onClick={flow.aiSubmit}>
              重新生成
            </button>
          )}
          {dialog.result ? (
            <button className={`${styles.btn} ${styles.primary}`} onClick={flow.aiApply}>
              {isNode ? '插入到画布' : '应用到节点'}
            </button>
          ) : (
            <button className={`${styles.btn} ${styles.primary}`} disabled={dialog.loading} onClick={flow.aiSubmit}>
              {dialog.loading ? '生成中…' : '生成'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

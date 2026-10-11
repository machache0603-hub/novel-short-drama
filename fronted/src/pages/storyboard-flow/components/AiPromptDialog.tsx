import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/aiDialog.module.css'

interface AiPromptDialogProps {
  flow: FlowController
}

export default function AiPromptDialog({ flow }: AiPromptDialogProps) {
  const dialog = flow.aiDialog
  if (!dialog || flow.modelDlgOpen) return null
  const isNode = dialog.mode === 'node'
  const isCreateNodes = dialog.mode === 'create-nodes'
  return (
    <div
      className={styles.overlay}
      onMouseDown={flow.onOverlayMouseDown}
      onClick={flow.onAiOverlayClick}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="AI 提示框">
        <div className={styles.head}>
          <span className={styles.aiMark}>AI</span>
          <h4>{isNode ? 'AI 生成任务节点' : isCreateNodes ? 'AI 创建任务块' : 'AI 润色输入'}</h4>
          <button className={styles.close} aria-label="关闭" onClick={flow.aiClose}>
            ✕
          </button>
        </div>

        <section className={styles.modelSection} aria-label="AI 模型选择">
          <div className={styles.modelHead}>
            <label className={styles.modelLabel} htmlFor="assist-model">使用模型</label>
            <button className={styles.manage} disabled={dialog.loading} onClick={flow.openModelDialog}>管理模型</button>
          </div>
          <div className={styles.selectWrap}>
            <select id="assist-model" aria-label="AI 使用模型" className={styles.modelSelect} value={dialog.model}
              disabled={dialog.loading || flow.models.length === 0} onChange={(e) => flow.aiSelectModel(e.target.value)}>
              {!flow.aiModelAvailable && <option value={dialog.model}>请选择模型</option>}
              {flow.models.map((model) => <option key={model.ref} value={model.ref}>{model.name}</option>)}
            </select>
            <svg className={styles.chevron} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 6.5 3 3 3-3" /></svg>
          </div>
          <p className={styles.modelHint}>{flow.aiModelNotice}</p>
        </section>

        {!isNode && flow.aiNode && (
          <div className={styles.context}>
            <div className={styles.label}>目标节点:{flow.aiNode.title}</div>
            <div className={styles.origin}>{flow.aiNodeInput}</div>
          </div>
        )}

        <div className={styles.sec}>
          <div className={styles.label}>{isNode ? '描述你想要的任务' : isCreateNodes ? '描述要创建的任务块、数量、名称和每个场景' : '润色要求(可留空,默认优化为更明确、可执行)'}</div>
          <textarea
            className={styles.prompt}
            value={flow.aiPrompt}
            disabled={dialog.loading}
            autoFocus
            placeholder={
              isNode
                ? '例如:把每集台词翻译成英文,保留说话人与情绪标签'
                : isCreateNodes
                  ? '例如:创建三个图片任务块，分别生成白天、黄昏、雨夜三个场景，名字分别命名为1、2、3'
                  : '例如:更简洁;补充输出格式要求;强调保持角色一致性'
            }
            onChange={(e) => flow.aiChangePrompt(e.target.value)}
          />
        </div>

        {dialog.result && (
          <div className={styles.sec}>
            <div className={styles.label}>{isCreateNodes ? `待创建任务块 · ${dialog.result.nodes?.length ?? 0} 个` : `生成结果${isNode && dialog.result.title ? ` · ${dialog.result.title}` : ''}`}</div>
            {isCreateNodes && dialog.result.nodes?.length ? <div className={styles.result}>
              {dialog.result.nodes.map((node, index) => <div key={`${node.title}-${index}`} className={styles.resultItem}>
                <strong>{node.title || `任务 ${index + 1}`}</strong> · {node.role === 'image' ? '图片' : node.role === 'video' ? '视频' : node.role === 'universal' ? '万能' : '文本'}<br />
                <span>{node.prompt}</span>
              </div>)}
            </div> : <div className={styles.result}>{dialog.result.instr}</div>}
          </div>
        )}

        {dialog.error && <div className={styles.error} role="alert">{dialog.error}</div>}
        {dialog.loading && <div className={styles.loading} role="status">正在使用所选模型生成，请稍候…</div>}

        <div className={styles.btns}>
          <button className={styles.btn} disabled={dialog.loading} onClick={flow.aiClose}>
            取消
          </button>
          <span className={styles.flex} />
          {dialog.result && (
            <button className={styles.btn} disabled={dialog.loading || !flow.aiModelAvailable} onClick={flow.aiSubmit}>
              重新生成
            </button>
          )}
          {dialog.result ? (
            <button className={`${styles.btn} ${styles.primary}`} disabled={dialog.loading} onClick={flow.aiApply}>
              {isNode ? '插入到画布' : isCreateNodes ? '创建任务块' : '应用到节点'}
            </button>
          ) : (
            <button className={`${styles.btn} ${styles.primary}`} disabled={dialog.loading || !flow.aiModelAvailable} onClick={flow.aiSubmit}>
              {dialog.loading ? '生成中…' : '生成'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

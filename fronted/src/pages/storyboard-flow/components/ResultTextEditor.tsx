import { useResultTextLayout } from '../logic/useResultTextLayout'
import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import styles from '../styles/taskContentEditor.module.css'

interface Props { node: NodeView; flow: FlowController; compact?: boolean }
export default function ResultTextEditor({ node, flow, compact }: Props) {
  const { setContainerEl } = useResultTextLayout()
  return <div ref={setContainerEl} className={`${styles.content} ${styles.taskScroll} ${compact ? styles.compact : ''}`} data-task-content="true" data-output-display="true">
    <div className={styles.heading}><h3>上游结果</h3><span role="status">{node.inputLoading ? '正在加载完整结果…' : '直接编辑 · 自动保存'}</span></div>
    {flow.resultTextSources(node.id).map(source => <label className={styles.resultField} key={source.id}>
      <span>{source.title}</span>
      <textarea className={styles.editor} aria-label={`编辑结果 ${source.title}`} value={source.text} aria-busy={node.inputLoading} disabled={source.disabled || node.inputLoading} onChange={event => flow.updateResultText(source.id, event.target.value)} onBlur={flow.saveResultText} spellCheck={false} />
    </label>)}
  </div>
}

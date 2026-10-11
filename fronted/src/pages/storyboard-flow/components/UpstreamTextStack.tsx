import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import { upstreamTextPreview, upstreamTextStatus } from '../logic/upstreamTextReferences'
import styles from '../styles/taskContentEditor.module.css'

interface Props {
  node: NodeView
  flow: FlowController
  compact?: boolean
}

export default function UpstreamTextStack({ node, flow, compact = false }: Props) {
  const items = node.upstreamTextReferences ?? []
  if (items.length === 0) return null
  const canInsert = !node.inputReadOnly && typeof flow.insertUpstreamRef === 'function'
  return <section className={`${styles.upstreamSources} ${compact ? styles.upstreamSourcesCompact : ''}`} aria-label="上游文字输入">
    <div className={styles.upstreamSourcesHeading}>
      <span>上游输入</span>
      <span>{items.length} 个任务</span>
    </div>
    <div className={styles.upstreamSourcesRow}>
      {items.map((item) => {
        const status = upstreamTextStatus(item)
        const preview = item.text ? upstreamTextPreview(item.text) : status
        return <button
          key={item.id}
          type="button"
          className={styles.upstreamSource}
          disabled={!canInsert}
          onMouseDown={flow.preserveInputSelection}
          onClick={() => flow.insertUpstreamRef(node.id, item.id)}
          title={`${item.title} · ${status} · 点击插入 @ 引用`}
          aria-label={`引用上游任务 ${item.title}`}
        >
          <span className={styles.upstreamSourceTop}>
            <span className={styles.upstreamSourceIcon} aria-hidden="true">T</span>
            <strong>{item.title}</strong>
            <span className={styles.upstreamSourceStatus}>{status}</span>
          </span>
          <span className={styles.upstreamSourcePreview}>{preview}</span>
          {canInsert && <span className={styles.upstreamSourceHint}>@ 引用</span>}
        </button>
      })}
    </div>
  </section>
}

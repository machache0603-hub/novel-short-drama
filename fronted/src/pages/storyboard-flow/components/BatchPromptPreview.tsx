import type { CanvasBatchController } from '../logic/useCanvasBatch'
import styles from '../styles/canvasBatch.module.css'

export default function BatchPromptPreview({ ui }: { ui: CanvasBatchController }) {
  const rule = ui.importer
  return <div className={styles.importPreview} role="region" aria-label="提示词分段预览" aria-busy={rule.pending}>
    <div className={styles.previewNote}><strong>按原文顺序导入</strong><span>{ui.chosenCount ? `当前可填入 ${ui.importTargets.length} 个任务` : `创建时使用编号 ${ui.names[0] ?? '—'} 起`}</span></div>
    {rule.pending ? <p className={styles.empty}>正在分析最新内容…</p> : <>
      {rule.parsed.error && <p className={styles.error}>{rule.parsed.error}</p>}
      {!rule.parsed.segments.length && <p className={styles.empty}>粘贴提示词并设置规则后，在这里核对每一段及其目标任务。</p>}
      <ol className={styles.segmentList}>{rule.parsed.segments.map((segment, index) => <li key={index}>
        <div className={styles.segmentHeading}><strong>第 {index + 1} 段 <span aria-hidden="true">→</span> {ui.chosenCount ? ui.importTargets[index]?.title ?? '暂无可导入目标' : ui.names[index] ? `新任务 ${ui.names[index]}` : '超出创建数量'}</strong><span>原文第 {segment.from}～{segment.to} 行</span></div>
        {segment.heading && <p className={styles.matchedHeading}>分隔标记（不导入）：{segment.heading}</p>}
        <pre>{rule.expanded === index ? segment.text : segment.text.slice(0, 500)}{rule.expanded !== index && segment.text.length > 500 ? '\n…' : ''}</pre>
        {segment.text.length > 500 && <button className={styles.link} onClick={() => rule.toggleExpanded(index)}>{rule.expanded === index ? '收起正文' : '展开完整正文'}</button>}
      </li>)}</ol>
    </>}
  </div>
}

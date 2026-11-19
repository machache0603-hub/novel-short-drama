import TextModelSelect from '../../../components/TextModelSelect'
import type { ReferenceMatchUi } from '../logic/useReferenceMatch'
import styles from '../styles/referenceMatch.module.css'

interface Props { ai: ReferenceMatchUi['ai'] }

export default function ReferenceAiPanel({ ai }: Props) {
  if (!ai.open) return null
  return <section className={styles.aiPanel} aria-label="AI 智能匹配">
    <div className={styles.aiRow}>
      <span className={styles.aiTitle}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5 11.6 8.4 17.5 10l-5.9 1.6L10 17.5l-1.6-5.9L2.5 10l5.9-1.6z" /></svg>AI 智能匹配</span>
      <TextModelSelect label="AI 匹配模型" className={styles.aiModel} value={ai.model} options={ai.options} onChange={ai.changeModel} disabled={ai.busy || !ai.options.length} placeholder={ai.options.length ? undefined : ai.loading ? '正在读取模型…' : '没有可用模型'} />
      <label className={styles.aiVision} title={ai.visionSupported ? '把候选缩略图（最多 12 张）一并发送给模型服务商' : '所选模型不支持识别图片'}>
        <input type="checkbox" checked={ai.vision} disabled={!ai.visionSupported || ai.busy} onChange={event => ai.toggleVision(event.target.checked)} />同时识别图片
      </label>
      <span className={styles.aiCost} data-over={ai.overReserve || undefined}>{ai.estimateText}</span>
      <button type="button" className={styles.primary} disabled={!ai.canRun} onClick={ai.run}>{ai.busy ? 'AI 匹配中…' : `开始匹配（${ai.rowCount} 项）`}</button>
    </div>
    <p className={styles.aiHint}>{ai.rowCount ? '只发送待判断条目的名称、介绍、正文节选和候选图片的标题、主体与形象，结果只预选，确认前不会修改正文。' : '当前没有需要 AI 判断的条目：已手动选择、跳过、沿用上次或介绍已写明形象的条目不会交给 AI。'}{ai.vision ? '勾选识别图片时，会把最多 12 张候选缩略图发送给模型服务商。' : ''}</p>
    {ai.summary && <p className={styles.aiSummary} aria-live="polite">{ai.summary}</p>}
    {ai.error && <p role="alert" className={styles.error}>{ai.error}</p>}
  </section>
}

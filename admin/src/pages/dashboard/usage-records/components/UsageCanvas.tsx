import type { UsageRecord } from '../../../../api/usageRecords'
import { usageCanvasView } from '../logic/canvasUsage'
import styles from '../styles/usageRecords.module.css'

export default function UsageCanvas({ record }: { record: UsageRecord }) {
  const view = usageCanvasView(record)
  if (!view) return null
  return <section className={styles.detailSection}>
    <h3>执行通道与任务诊断</h3>
    {view.snapshotOnly && <p className={styles.muted}>以下为原任务已保存的状态快照，未补写历史执行日志。</p>}
    <dl className={styles.facts}>{view.facts.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
    {view.fields.length > 0 && <>
      <h4>{view.diagnosticTitle}</h4>
      <dl className={styles.facts}>{view.fields.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
      <p className={styles.muted}>数值为原任务返回的状态，不据此推断审核、额度或其他业务原因。</p>
    </>}
  </section>
}

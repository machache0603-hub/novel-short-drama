import type { UsageRecord } from '../../../../api/usageRecords'
import { referenceTimingView } from '../logic/referenceTimings'
import styles from '../styles/usageRecords.module.css'

export default function UsageReferenceTimings({ record }: { record: UsageRecord }) {
  const values = referenceTimingView(record)
  return values.length > 0 ? <section className={styles.detailSection}>
    <h3>参考素材传输耗时</h3>
    <p className={styles.muted}>按原素材 ID、SHA256 和序号关联。各段为首次实际测量，缺失表示未采集；并发阶段耗时不能相加作为总耗时。</p>
    {values.map(value => <section key={value.id}>
      <h4>{value.title}</h4>
      <p className={styles.digest}>资产 ID：{value.assetId}<br />SHA256：{value.sha256}</p>
      <dl className={styles.facts}>{value.fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
    </section>)}
  </section> : null
}

import StatusPill from '../../../../components/StatusPill'
import type { CapabilityView } from '../logic/routeCapabilities'
import styles from '../styles/routeCapabilities.module.css'

interface Props {
  view: CapabilityView
  heading: string
}

// 文本分组的有效能力：结论、原因说明与逐个候选状态，全部来自服务端计算结果。
export default function RouteCapabilities({ view, heading }: Props) {
  return (
    <section className={styles.box} data-tone={view.tone} aria-label={heading}>
      <p className={styles.title}><span>{heading}</span><strong>{view.title}</strong></p>
      {view.lines.map(line => <p key={line} className={styles.line}>{line}</p>)}
      {view.candidates.length > 0 && <details className={styles.details}>
        <summary>候选明细（{view.candidates.length}）</summary>
        <ul>{view.candidates.map(item => <li key={item.key}>
          <span className={styles.name}>{item.name}</span>
          <StatusPill tone={item.tone}>{item.status}</StatusPill>
          {item.detail && <small>{item.detail}</small>}
        </li>)}</ul>
      </details>}
    </section>
  )
}

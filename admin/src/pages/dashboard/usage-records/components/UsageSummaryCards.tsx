import type { UsageSummary } from '../../../../api/usageRecords'
import { usageTime } from '../logic/format'
import { summaryMetrics } from '../logic/report'
import styles from '../styles/usageRecords.module.css'

interface Props {
  category: string
  period: string
  summary: UsageSummary | null
  error: string
  onPeriod: (period: string) => void
  onRetry: () => void
}

export default function UsageSummaryCards({ category, period, summary, error, onPeriod, onRetry }: Props) {
  return (
    <section aria-label="用量汇总" className={styles.summary} aria-busy={!summary && !error}>
      <div className={styles.summaryGrid}>
        <article className={styles.summaryCard}>
          <button type="button" className={styles.periodButton} aria-pressed={period === '24h'} onClick={() => onPeriod('24h')}>
            <strong>近 24 小时</strong>
            <small>{summary ? usageTime(summary.day.from) + ' 起' : '查看此时段明细'}</small>
          </button>
          <dl className={styles.summaryMetrics}>{summaryMetrics(category, summary?.day).map(metric => <div key={metric.label}>
            <dt>{metric.label}</dt><dd>{metric.value}</dd>{metric.coverage && <dd className={styles.coverage}>{metric.coverage}</dd>}
          </div>)}</dl>
        </article>
        <article className={styles.summaryCard}>
          <button type="button" className={styles.periodButton} aria-pressed={period === '30d'} onClick={() => onPeriod('30d')}>
            <strong>近 30 天</strong>
            <small>{summary ? usageTime(summary.month.from) + ' 起' : '查看此时段明细'}</small>
          </button>
          <dl className={styles.summaryMetrics}>{summaryMetrics(category, summary?.month).map(metric => <div key={metric.label}>
            <dt>{metric.label}</dt><dd>{metric.value}</dd>{metric.coverage && <dd className={styles.coverage}>{metric.coverage}</dd>}
          </div>)}</dl>
        </article>
      </div>
      {error ? <p className={styles.summaryNote} role="status">用量汇总读取失败。{error} <button type="button" onClick={onRetry}>重试汇总</button></p>
        : <p className={styles.summaryNote}>{summary ? `按请求提交时间汇总 · 截至 ${usageTime(summary.asOf)}` : '正在读取两个时段的用量汇总…'}</p>}
    </section>
  )
}

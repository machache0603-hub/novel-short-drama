import type { ReactNode } from 'react'
import { buildPager } from './logic/pager'
import styles from './styles/pagination.module.css'

interface Props {
  page: number
  totalPages: number
  onChange: (page: number) => void
  busy?: boolean
  label: string
  summary?: ReactNode
  // 页码少的列表只显示上一页 / 下一页。
  compact?: boolean
}

export default function Pagination({ page, totalPages, onChange, busy, label, summary, compact }: Props) {
  return (
    <div className={styles.pagination}>
      <span className={styles.summary}>{summary}</span>
      <nav className={styles.pages} aria-label={label}>
        <button type="button" aria-label="上一页" disabled={busy || page <= 1} onClick={() => onChange(page - 1)}>{compact ? '上一页' : '‹'}</button>
        {!compact && buildPager(page, totalPages).map((item, index) => item === '…'
          ? <span key={`gap-${index}`} className={styles.gap} aria-hidden="true">…</span>
          : <button key={item} type="button" aria-label={`第 ${item} 页`} aria-current={item === page ? 'page' : undefined} disabled={busy} onClick={() => onChange(item)}>{item}</button>)}
        <button type="button" aria-label="下一页" disabled={busy || page >= totalPages} onClick={() => onChange(page + 1)}>{compact ? '下一页' : '›'}</button>
      </nav>
    </div>
  )
}

import type { ReactNode } from 'react'
import styles from './styles/dataTable.module.css'

interface Props {
  label: string
  children: ReactNode
  // 表格下方的状态占位（加载 / 空 / 失败），无数据时显示。
  state?: ReactNode
  footer?: ReactNode
  busy?: boolean
  // 高度不受限的短表（如磁盘列表）不需要内部纵向滚动。
  fit?: boolean
}

// 统一表格外框：表头固定、带 data-sticky="end" 的操作列固定在右侧、窄屏仅表格内部横向滚动。
export default function DataTable({ label, children, state, footer, busy, fit }: Props) {
  return (
    <div className={styles.frame}>
      <div className={`${styles.scroll} ${fit ? styles.fit : ''} ${busy ? styles.busy : ''}`} role="region" aria-label={label} aria-busy={busy || undefined} tabIndex={0}>
        {children}
      </div>
      {state}
      {footer && <div className={styles.footer}>{footer}</div>}
    </div>
  )
}

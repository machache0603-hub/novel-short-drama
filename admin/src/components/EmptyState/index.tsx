import type { ReactNode } from 'react'
import Icon from '../Icon'
import { kindIcon } from './logic/kindIcon'
import styles from './styles/emptyState.module.css'

export type EmptyKind = 'empty' | 'search' | 'loading' | 'error' | 'plug' | 'lock'

interface Props {
  kind?: EmptyKind
  title: string
  description?: ReactNode
  action?: ReactNode
  compact?: boolean
}

// 加载 / 空数据 / 失败 / 未接入 / 无权限 五种状态共用同一块占位，保证各页面表现一致。
export default function EmptyState({ kind = 'empty', title, description, action, compact }: Props) {
  return (
    <div className={`${styles.state} ${compact ? styles.compact : ''}`} data-kind={kind} role={kind === 'error' ? 'alert' : 'status'} aria-busy={kind === 'loading' || undefined}>
      <span className={styles.badge}>
        {kind === 'loading' ? <span className={styles.spinner} /> : <Icon name={kindIcon(kind)} size={20} />}
      </span>
      <strong className={styles.title}>{title}</strong>
      {description && <p className={styles.description}>{description}</p>}
      {action && <div className={styles.action}>{action}</div>}
    </div>
  )
}

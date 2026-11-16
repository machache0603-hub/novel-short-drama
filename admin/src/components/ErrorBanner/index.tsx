import type { ReactNode } from 'react'
import Icon from '../Icon'
import styles from './styles/errorBanner.module.css'

interface Props {
  message: ReactNode
  onRetry?: () => void
  retrying?: boolean
  retryLabel?: string
  // warning 用于“已显示旧数据”这类非阻断提示。
  tone?: 'error' | 'warning'
}

export default function ErrorBanner({ message, onRetry, retrying, retryLabel = '重试', tone = 'error' }: Props) {
  return (
    <div className={styles.banner} data-tone={tone} role="alert">
      <Icon name="alert" size={16} className={styles.icon} />
      <div className={styles.message}>{message}</div>
      {onRetry && (
        <button type="button" className={styles.retry} onClick={onRetry} disabled={retrying}>
          {retrying ? '正在重试…' : retryLabel}
        </button>
      )}
    </div>
  )
}

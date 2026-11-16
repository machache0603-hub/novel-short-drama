import type { ReactNode } from 'react'
import styles from './styles/pageHeader.module.css'

interface Props {
  eyebrow?: string
  title: string
  description?: ReactNode
  actions?: ReactNode
  // 页头下方的状态行（统计胶囊、最后更新时间等）。
  meta?: ReactNode
}

export default function PageHeader({ eyebrow, title, description, actions, meta }: Props) {
  return (
    <header className={styles.header}>
      <div className={styles.text}>
        {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
        <h1 className={styles.title}>{title}</h1>
        {description && <p className={styles.description}>{description}</p>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
      {meta && <div className={styles.meta}>{meta}</div>}
    </header>
  )
}

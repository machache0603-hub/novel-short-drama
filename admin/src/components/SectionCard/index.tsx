import type { ReactNode } from 'react'
import styles from './styles/sectionCard.module.css'

interface Props {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  children?: ReactNode
  // 表格等需要贴边的内容去掉内边距。
  flush?: boolean
  label?: string
  labelledBy?: string
  id?: string
  busy?: boolean
  className?: string
  headingLevel?: 2 | 3
}

export default function SectionCard({ title, description, actions, footer, children, flush, label, labelledBy, id, busy, className, headingLevel = 2 }: Props) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2'
  const hasHead = Boolean(title || description || actions)
  return (
    <section id={id} className={`${styles.card} ${className ?? ''}`} aria-label={label} aria-labelledby={labelledBy} aria-busy={busy || undefined}>
      {hasHead && (
        <header className={styles.head}>
          <div className={styles.headText}>
            {title && <Heading className={styles.title} id={labelledBy}>{title}</Heading>}
            {description && <p className={styles.description}>{description}</p>}
          </div>
          {actions && <div className={styles.actions}>{actions}</div>}
        </header>
      )}
      {children !== undefined && <div className={flush ? styles.flushBody : styles.body}>{children}</div>}
      {footer && <footer className={styles.footer}>{footer}</footer>}
    </section>
  )
}

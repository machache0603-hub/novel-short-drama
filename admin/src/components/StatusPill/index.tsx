import type { ReactNode } from 'react'
import styles from './styles/statusPill.module.css'

export type PillTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

interface Props {
  tone?: PillTone
  children: ReactNode
  title?: string
}

export default function StatusPill({ tone = 'neutral', children, title }: Props) {
  return <span className={styles.pill} data-tone={tone} title={title}>{children}</span>
}

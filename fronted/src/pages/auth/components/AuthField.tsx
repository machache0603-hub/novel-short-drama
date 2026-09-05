import type { ReactNode } from 'react'
import styles from '../styles/auth.module.css'

interface AuthFieldProps {
  label: string
  en: string
  error?: string
  children: ReactNode
}

export default function AuthField({ label, en, error, children }: AuthFieldProps) {
  return (
    <div className={`${styles.field} ${error ? styles.err : ''}`}>
      <label className={styles.label}>
        <span>{label}</span>
        <small>{en}</small>
      </label>
      <div className={styles.ctl}>{children}</div>
      {error && <p className={styles.hint}>{error}</p>}
    </div>
  )
}

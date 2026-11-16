import type { FormEvent, ReactNode } from 'react'
import styles from './styles/toolbar.module.css'

interface Props {
  children: ReactNode
  // 右侧操作区（刷新、导出等）。
  end?: ReactNode
  label?: string
  // 提供时整条工具栏是一个表单，回车即提交筛选。
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  role?: 'search' | 'region'
}

export default function Toolbar({ children, end, label, onSubmit, role }: Props) {
  const body = <>{<div className={styles.start}>{children}</div>}{end && <div className={styles.end}>{end}</div>}</>
  return onSubmit
    ? <form className={styles.toolbar} role={role} aria-label={label} onSubmit={onSubmit}>{body}</form>
    : <div className={styles.toolbar} role={role} aria-label={label}>{body}</div>
}

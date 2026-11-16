import type { FormEvent, ReactNode, SyntheticEvent } from 'react'
import Icon from '../Icon'
import { useDrawer } from './logic/useDrawer'
import styles from './styles/drawer.module.css'

interface Props {
  title: ReactNode
  titleId: string
  eyebrow?: string
  description?: ReactNode
  // 需要保留旧无障碍名称时用 label 覆盖标题。
  label?: string
  children: ReactNode
  footer?: ReactNode
  onDismiss?: () => void
  closeLabel?: string
  busy?: boolean
  size?: 'md' | 'lg' | 'xl'
  // 居中弹窗形态（较短的对话框）。
  variant?: 'drawer' | 'modal'
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void
  // 已有 hook 自己管理 showModal / Esc 时传入，保持原行为。
  setDialogEl?: (el: HTMLDialogElement | null) => void
  onCancel?: (event: SyntheticEvent<HTMLDialogElement>) => void
  describedBy?: string
}

export default function Drawer(props: Props) {
  const { openModal, onCancel } = useDrawer(props.busy, props.onDismiss)
  const content = <>
    <div className={styles.body}>{props.children}</div>
    {props.footer && <footer className={styles.footer}>{props.footer}</footer>}
  </>
  return (
    <dialog
      ref={props.setDialogEl ?? openModal}
      onCancel={props.onCancel ?? onCancel}
      className={`${styles.dialog} ${props.variant === 'modal' ? styles.modal : styles.drawer}`}
      data-size={props.size ?? 'md'}
      aria-label={props.label}
      aria-labelledby={props.label ? undefined : props.titleId}
      aria-describedby={props.describedBy}
    >
      <header className={styles.header}>
        <div className={styles.heading}>
          {props.eyebrow && <p className={styles.eyebrow}>{props.eyebrow}</p>}
          <h2 id={props.titleId}>{props.title}</h2>
          {props.description && <div className={styles.description}>{props.description}</div>}
        </div>
        {props.onDismiss && (
          <button type="button" className={styles.close} onClick={props.onDismiss} disabled={props.busy} aria-label={props.closeLabel ?? '关闭'}>
            <Icon name="close" size={16} />
          </button>
        )}
      </header>
      {props.onSubmit ? <form className={styles.form} onSubmit={props.onSubmit}>{content}</form> : content}
    </dialog>
  )
}

import styles from './styles/confirmDialog.module.css'

interface ConfirmDialogProps {
  title: string
  body: string
  confirmText: string
  danger?: boolean
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}

// 危险操作确认弹窗:标题动词化,正文写明对象与后果;确认键按语义取色。
export default function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      onKeyDown={(e) => e.key === 'Escape' && props.onCancel()}
    >
      <div className={styles.dialog}>
        <b className={styles.title}>{props.title}</b>
        <p className={styles.body}>{props.body}</p>
        <div className={styles.ops}>
          <button className={styles.cancel} disabled={props.busy} onClick={props.onCancel}>
            取消
          </button>
          <button
            className={props.danger ? styles.danger : styles.primary}
            disabled={props.busy}
            autoFocus
            onClick={props.onConfirm}
          >
            {props.busy ? '处理中…' : props.confirmText}
          </button>
        </div>
      </div>
    </div>
  )
}

import type { WorkbenchController } from '../logic/useWorkbench'
import styles from '../styles/confirmDialog.module.css'

interface ConfirmDialogProps {
  wb: WorkbenchController
}

export default function ConfirmDialog({ wb }: ConfirmDialogProps) {
  if (!wb.dialog) return null
  return (
    <div className={styles.overlay} onClick={wb.onDialogOverlayClick}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label={wb.dialog.title}>
        <h4>{wb.dialog.title}</h4>
        <p>{wb.dialog.body}</p>
        <div className={styles.row}>
          {wb.dialog.buttons.map((btn) => (
            <button
              key={btn.label}
              className={`${styles.btn} ${btn.kind !== 'normal' ? styles[btn.kind] : ''}`}
              onClick={() => wb.onDialogButton(btn)}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

import type { ReactNode } from 'react'
import { useApiAccessDialog } from '../logic/useApiAccessDialog'
import styles from '../styles/apiAccess.module.css'

interface Props { title: string; busy: boolean; onClose: () => void; children: ReactNode }

export default function ApiAccessDialog({ title, busy, onClose, children }: Props) {
  const { setDialogElement, cancel } = useApiAccessDialog(busy, onClose)
  return <dialog ref={setDialogElement} onCancel={cancel} className={styles.dialog} aria-label={title}>
    <header className={styles.dialogHeader}><h2>{title}</h2><button type="button" className={styles.close} onClick={onClose} disabled={busy} aria-label="关闭">×</button></header>
    {children}
  </dialog>
}

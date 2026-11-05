import type { ReactNode } from 'react'
import { useVideoApiDialog } from '../logic/useVideoApiDialog'
import styles from '../styles/videoApi.module.css'

interface Props {
  title: string
  busy: boolean
  onClose: () => void
  children: ReactNode
}

export default function VideoApiDialog({ title, busy, onClose, children }: Props) {
  const { setDialogElement, cancel } = useVideoApiDialog(busy, onClose)
  return <dialog ref={setDialogElement} onCancel={cancel} className={styles.dialog} aria-label={title}>
    <header className={styles.dialogHeader}>
      <h2>{title}</h2>
      <button type="button" className={styles.close} aria-label="关闭" disabled={busy} onClick={onClose}>×</button>
    </header>
    {children}
  </dialog>
}

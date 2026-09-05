import styles from '../styles/toast.module.css'

interface ToastProps {
  message: string
}

export default function Toast({ message }: ToastProps) {
  return (
    <div className={styles.toast} role="status">
      {message}
    </div>
  )
}

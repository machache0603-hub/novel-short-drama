import styles from '../styles/toast.module.css'

interface FlowToastProps {
  message: string
}

export default function FlowToast({ message }: FlowToastProps) {
  return (
    <div className={styles.toast} role="status">
      {message}
    </div>
  )
}

import styles from './styles/toast.module.css'

// 右下角轻提示：由页面主 hook 控制文字与自动消失。
export default function Toast({ message }: { message: string }) {
  if (!message) return null
  return <div className={styles.toast} role="status">{message}</div>
}

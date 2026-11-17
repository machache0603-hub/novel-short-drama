import ErrorBanner from '../../../components/ErrorBanner'
import styles from '../styles/permissionError.module.css'

interface Props {
  message: string
  onRetry: () => void
  onLogout: () => void
}

// 权限读取失败时不显示任何后台功能，只提供重试和退出登录。
export default function PermissionError({ message, onRetry, onLogout }: Props) {
  return (
    <main className={styles.wrap}>
      <div className={styles.panel}>
        <h1>无法进入管理工作站</h1>
        <ErrorBanner message={`${message}。为避免误显示操作入口，暂不加载后台功能。`} onRetry={onRetry} />
        <button type="button" className={styles.logout} onClick={onLogout}>退出登录</button>
      </div>
    </main>
  )
}

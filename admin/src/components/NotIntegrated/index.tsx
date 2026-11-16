import EmptyState from '../EmptyState'
import styles from './styles/notIntegrated.module.css'

interface Props {
  feature: string
  endpoints: string[]
  onRetry?: () => void
}

// 接口契约已在前端定义、后端尚未实现：说明需要的接口，后端实现后页面自动生效。
export default function NotIntegrated({ feature, endpoints, onRetry }: Props) {
  return (
    <div className={styles.wrap}>
      <EmptyState
        kind="plug"
        title="后端未接入"
        description={<>「{feature}」的界面与接口契约已就绪，后端实现以下接口后自动生效，无需再改前端。契约说明见 <code>docs/admin-console-contracts.md</code>。</>}
        action={onRetry && <button type="button" className={styles.retry} onClick={onRetry}>重新检测</button>}
      />
      <ul className={styles.endpoints} aria-label="需要实现的接口">
        {endpoints.map(endpoint => <li key={endpoint}><code>{endpoint}</code></li>)}
      </ul>
    </div>
  )
}

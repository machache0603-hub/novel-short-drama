import type { ApiUser } from '../../../api/user'
import type { DashboardTab } from '../logic/types'
import { avatarChar } from '../logic/format'
import styles from '../styles/dashboardSidebar.module.css'

interface Props {
  tab: DashboardTab
  onSelect: (tab: DashboardTab) => void
  user: ApiUser
  onLogout: () => void
}

export default function DashboardSidebar({ tab, onSelect, user, onLogout }: Props) {
  return (
    <aside className={styles.sidebar}>
      <div className={styles.brand}>
        <i>穹</i>
        <div>
          <b>穹智堂</b>
          <small>ADMIN CONSOLE</small>
        </div>
      </div>
      <p className={styles.group}>洞察</p>
      <button
        className={styles.item}
        aria-current={tab === 'overview'}
        onClick={() => onSelect('overview')}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M1.5 12.5V8M5.2 12.5V4M8.8 12.5V6.5M12.5 12.5V1.8" />
        </svg>
        数据概览
      </button>
      <p className={styles.group}>治理</p>
      <button
        className={styles.item}
        aria-current={tab === 'users'}
        onClick={() => onSelect('users')}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4">
          <circle cx="7" cy="4.4" r="2.6" />
          <path d="M1.8 12.6c.6-2.7 2.7-4 5.2-4s4.6 1.3 5.2 4" />
        </svg>
        用户管理
      </button>
      <p className={styles.group}>系统</p>
      <button className={styles.item} aria-current={tab === 'system-monitor'} onClick={() => onSelect('system-monitor')}>
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M1 7h3l2-4 2 8 2-4h3" /></svg>
        系统监控
      </button>
      <button className={styles.item} aria-current={tab === 'settings'} onClick={() => onSelect('settings')}>
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4">
          <circle cx="7" cy="7" r="2.2" />
          <path d="M7 1v2M7 11v2M1 7h2M11 7h2M2.8 2.8l1.4 1.4M9.8 9.8l1.4 1.4M11.2 2.8L9.8 4.2M4.2 9.8l-1.4 1.4" />
        </svg>
        系统设置
      </button>
      <button className={styles.item} aria-current={tab === 'model-routes'} onClick={() => onSelect('model-routes')}>管理分组</button>
      <button className={styles.item} aria-current={tab === 'account-settings'} onClick={() => onSelect('account-settings')}>账号设置</button>
      <div className={styles.spacer} />
      <div className={styles.account}>
        <i>{avatarChar(user.nickname)}</i>
        <div>
          <b>{user.nickname}</b>
          <small>管理员</small>
        </div>
        <button className={styles.logout} title="退出登录" onClick={onLogout}>
          退出
        </button>
      </div>
    </aside>
  )
}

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
      <button className={styles.item} aria-current={tab === 'usage-records'} onClick={() => onSelect('usage-records')}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2.5" y="1.5" width="9" height="11" rx="1.5" /><path d="M5 4.5h4M5 7h4M5 9.5h2.5" /></svg>
        使用记录
      </button>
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
      <button className={styles.item} aria-current={tab === 'model-routes'} onClick={() => onSelect('model-routes')}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="4.5" y="1" width="5" height="3.5" rx="1" /><rect x="1" y="9.5" width="4" height="3.5" rx="1" /><rect x="9" y="9.5" width="4" height="3.5" rx="1" /><path d="M7 4.5v2.5M3 9.5V7h8v2.5" /></svg>
        管理分组
      </button>
      <button className={styles.item} aria-current={tab === 'video-api'} onClick={() => onSelect('video-api')}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="m4.5 3-3 4 3 4m5-8 3 4-3 4M8 1.5l-2 11" /></svg>
        开放 API
      </button>
      <button className={styles.item} aria-current={tab === 'account-settings'} onClick={() => onSelect('account-settings')}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="1" y="2" width="12" height="10" rx="2" /><circle cx="5" cy="5.5" r="1.5" /><path d="M2.8 10c.3-1.5 1-2 2.2-2s1.9.5 2.2 2M9 5h2M9 8h2" /></svg>
        账号设置
      </button>
      <button className={styles.item} aria-current={tab === 'cookie-management'} onClick={() => onSelect('cookie-management')}>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="4.5" cy="4.5" r="3" /><path d="m6.6 6.6 5.9 5.9m-3.9-3.9 1.8-1.8m.1 3.7 1.8-1.8" /></svg>
        Cookie 管理
      </button>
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

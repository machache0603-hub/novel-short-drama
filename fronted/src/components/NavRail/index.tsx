import type { ApiUser } from '../../api/user'
import type { Route } from '../../hooks/useHashRoute'
import type { Theme } from '../../hooks/useTheme'
import styles from './styles/navRail.module.css'

interface NavRailProps {
  active: Route
  onNavigate: (r: Route) => void
  theme: Theme
  onToggleTheme: () => void
  user: ApiUser | null
  onLogout: () => void
}

export default function NavRail({ active, onNavigate, theme, onToggleTheme, user, onLogout }: NavRailProps) {
  return (
    <nav className={styles.rail} aria-label="全局导航">
      <div className={styles.brand} title="穹智堂智能创作工作站">
        穹
      </div>
      <button
        className={styles.item}
        aria-current={active === 'workbench'}
        title="穹智堂编辑器"
        onClick={() => onNavigate('workbench')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 3h7l3.5 3.5V17H5z" />
          <path d="M12 3v4h4M8 10.5h4.5M8 13.5h3" />
        </svg>
        <small>编辑器</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'storyboard-flow'}
        title="分镜工作流"
        onClick={() => onNavigate('storyboard-flow')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="5" cy="10" r="2.2" />
          <circle cx="15" cy="5" r="2.2" />
          <circle cx="15" cy="15" r="2.2" />
          <path d="M7 9.2 12.8 5.8M7 10.8l5.8 3.4" />
        </svg>
        <small>工作流</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'presets'}
        title="锦囊 · 预设提示词库"
        onClick={() => onNavigate('presets')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 2.5c2.8 2 4.6 2.6 6.5 2.8-.3 6.4-2.4 9.9-6.5 12.2C5.9 15.2 3.8 11.7 3.5 5.3c1.9-.2 3.7-.8 6.5-2.8z" />
          <path d="M7 9.5c1.8 1.2 4.2 1.2 6 0" />
        </svg>
        <small>锦囊</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'characters'}
        title="角色卡 · 人物、场景、道具与关系图"
        onClick={() => onNavigate('characters')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="2.8" width="14" height="14.4" rx="2.4" />
          <circle cx="10" cy="7.7" r="2.2" />
          <path d="M6.3 14c.7-2 2-3 3.7-3s3 .9 3.7 3" />
        </svg>
        <small>角色卡</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'assets'}
        title="资产库"
        onClick={() => onNavigate('assets')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 6A1.5 1.5 0 0 1 4 4.5h3.4L9 6.3h7A1.5 1.5 0 0 1 17.5 7.8v6.7A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5z" />
          <path d="M6.5 11.2 8.4 13l3-3.1 2.4 2.7" />
        </svg>
        <small>资产库</small>
      </button>
      <span className={styles.spacer} />
      <button
        className={styles.item}
        title={theme === 'dark' ? '切换为日间模式' : '切换为夜间模式'}
        aria-label={theme === 'dark' ? '切换为日间模式' : '切换为夜间模式'}
        onClick={onToggleTheme}
      >
        {theme === 'dark' ? (
          <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="10" cy="10" r="4" />
            <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4" />
          </svg>
        ) : (
          <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M16.5 12.5A7 7 0 0 1 7.5 3.5a7 7 0 1 0 9 9z" />
          </svg>
        )}
        <small>{theme === 'dark' ? '日间' : '夜间'}</small>
      </button>
      {user && (
        <button
          className={styles.item}
          title={`退出登录(${user.nickname})`}
          onClick={onLogout}
        >
          <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12.5 3H5v14h7.5M9 10h8.5M14.5 6.5 18 10l-3.5 3.5" />
          </svg>
          <small>退出</small>
        </button>
      )}
    </nav>
  )
}

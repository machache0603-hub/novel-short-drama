import type { ApiUser } from '../../api/user'
import type { Route } from '../../hooks/useHashRoute'
import type { Theme } from '../../hooks/useTheme'
import { NAV_LABELS } from './logic/navLabels'
import { useNavRail } from './logic/useNavRail'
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
  const { hidden, toggleHidden, collapsed, copyInvite, inviteMessage } = useNavRail(user?.inviteCode)
  if (hidden) return <button className={styles.restoreButton} onClick={toggleHidden} aria-label="显示侧边栏" title="显示侧边栏" aria-expanded={false}>
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="3" y="3.5" width="14" height="13" rx="2" /><path d="M7.5 3.5v13m3-9 3 2.5-3 2.5" /></svg>
  </button>
  return (
    <nav className={`${styles.rail} ${collapsed ? styles.collapsed : ''}`} aria-label="全局导航">
      <div className={styles.header}>
        <div className={styles.identity} title="漫剧造梦场">
          <span className={styles.brand}>梦</span>
          <span className={styles.brandName}>漫剧造梦场</span>
        </div>
        <button className={styles.collapseButton} onClick={toggleHidden} aria-label="隐藏侧边栏" aria-expanded={true} title="隐藏侧边栏">
          <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="3" y="3.5" width="14" height="13" rx="2" />
            <path d="M7.5 3.5v13" />
          </svg>
        </button>
      </div>
      <div className={styles.navigation}>
      <button
        className={styles.item}
        aria-current={active === 'workbench' ? 'page' : undefined}
        title={NAV_LABELS['workbench']}
        aria-label={NAV_LABELS['workbench']}
        onClick={() => onNavigate('workbench')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 3h7l3.5 3.5V17H5z" />
          <path d="M12 3v4h4M8 10.5h4.5M8 13.5h3" />
        </svg>
        <small>{NAV_LABELS['workbench']}</small>
      </button>
      <a
        className={styles.item}
        href="#/storyboard-flow"
        target="_blank"
        rel="noopener noreferrer"
        title={`${NAV_LABELS['storyboard-flow']}（在新标签页打开）`}
        aria-label={`${NAV_LABELS['storyboard-flow']}（在新标签页打开）`}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="5" cy="10" r="2.2" />
          <circle cx="15" cy="5" r="2.2" />
          <circle cx="15" cy="15" r="2.2" />
          <path d="M7 9.2 12.8 5.8M7 10.8l5.8 3.4" />
        </svg>
        <small>{NAV_LABELS['storyboard-flow']}</small>
      </a>
      <button
        className={styles.item}
        aria-current={active === 'presets' ? 'page' : undefined}
        title={NAV_LABELS['presets']}
        aria-label={NAV_LABELS['presets']}
        onClick={() => onNavigate('presets')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 2.5c2.8 2 4.6 2.6 6.5 2.8-.3 6.4-2.4 9.9-6.5 12.2C5.9 15.2 3.8 11.7 3.5 5.3c1.9-.2 3.7-.8 6.5-2.8z" />
          <path d="M7 9.5c1.8 1.2 4.2 1.2 6 0" />
        </svg>
        <small>{NAV_LABELS['presets']}</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'characters' ? 'page' : undefined}
        title={NAV_LABELS['characters']}
        aria-label={NAV_LABELS['characters']}
        onClick={() => onNavigate('characters')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="2.8" width="14" height="14.4" rx="2.4" />
          <circle cx="10" cy="7.7" r="2.2" />
          <path d="M6.3 14c.7-2 2-3 3.7-3s3 .9 3.7 3" />
        </svg>
        <small>{NAV_LABELS['characters']}</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'assets' ? 'page' : undefined}
        title={NAV_LABELS['assets']}
        aria-label={NAV_LABELS['assets']}
        onClick={() => onNavigate('assets')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 6A1.5 1.5 0 0 1 4 4.5h3.4L9 6.3h7A1.5 1.5 0 0 1 17.5 7.8v6.7A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5z" />
          <path d="M6.5 11.2 8.4 13l3-3.1 2.4 2.7" />
        </svg>
        <small>{NAV_LABELS['assets']}</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'docs' ? 'page' : undefined}
        title={NAV_LABELS['docs']}
        aria-label={NAV_LABELS['docs']}
        onClick={() => onNavigate('docs')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 4.5C7.7 3.2 5.1 3 2.5 3.8v12C5.1 15 7.7 15.2 10 16.5c2.3-1.3 4.9-1.5 7.5-.7v-12C14.9 3 12.3 3.2 10 4.5zM10 4.5v12" />
          <path d="m5 7 2.5.4M5 10l2.5.4m5-3L15 7m-2.5 3.4L15 10" />
        </svg>
        <small>{NAV_LABELS['docs']}</small>
      </button>
      <button
        className={styles.item}
        aria-current={active === 'api-access' ? 'page' : undefined}
        title={NAV_LABELS['api-access']}
        aria-label={NAV_LABELS['api-access']}
        onClick={() => onNavigate('api-access')}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 5-4 5 4 5m8-10 4 5-4 5M12 2l-4 16" /></svg>
        <small>{NAV_LABELS['api-access']}</small>
      </button>
      </div>
      <span className={styles.spacer} />
      <div className={styles.footer}>
      {user?.inviteCode && <button className={styles.item} onClick={copyInvite} title={inviteMessage || `我的邀请码：${user.inviteCode}`} aria-label={inviteMessage || `复制邀请码 ${user.inviteCode}`}>
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="6" y="6" width="11" height="11" rx="2" /><path d="M13 6V3H3v10h3" /></svg>
        <small>{inviteMessage || '我的邀请码'}</small>
      </button>}

      <button
        className={styles.item}
        title={theme === 'dark' ? '日间' : '夜间'}
        aria-label={theme === 'dark' ? '日间' : '夜间'}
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
          title="退出"
          aria-label="退出"
          onClick={onLogout}
        >
          <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12.5 3H5v14h7.5M9 10h8.5M14.5 6.5 18 10l-3.5 3.5" />
          </svg>
          <small>退出</small>
        </button>
      )}
      </div>
    </nav>
  )
}

import type { KeyboardEvent } from 'react'
import type { ApiUser } from '../../../api/user'
import Icon from '../../../components/Icon'
import { avatarChar } from '../../../utils/format'
import type { NavGroupView } from '../logic/navModel'
import styles from '../styles/sidebar.module.css'

interface Props {
  nav: NavGroupView[]
  collapsed: string[]
  onToggleGroup: (id: string, active: boolean) => void
  drawerOpen: boolean
  onCloseDrawer: () => void
  onDrawerKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  setDrawerEl: (el: HTMLElement | null) => void
  user: ApiUser
  roleName: string
  onLogout: () => void
}

export default function Sidebar({ nav, collapsed, onToggleGroup, drawerOpen, onCloseDrawer, onDrawerKeyDown, setDrawerEl, user, roleName, onLogout }: Props) {
  return <>
    <div className={styles.scrim} data-open={drawerOpen} onClick={onCloseDrawer} aria-hidden="true" />
    <aside
      ref={setDrawerEl}
      id="admin-sidebar"
      className={styles.sidebar}
      data-open={drawerOpen}
      aria-label="管理后台导航"
      aria-modal={drawerOpen || undefined}
      role={drawerOpen ? 'dialog' : undefined}
      onKeyDown={onDrawerKeyDown}
    >
      <div className={styles.brand}>
        <span className={styles.logo} aria-hidden="true">梦</span>
        <div className={styles.brandText}>
          <b>漫剧造梦场</b>
          <small>管理工作站</small>
        </div>
        <button type="button" className={styles.closeDrawer} onClick={onCloseDrawer} aria-label="关闭导航">
          <Icon name="close" size={16} />
        </button>
      </div>
      <nav className={styles.nav} aria-label="后台页面">
        {nav.map(group => {
          const isCollapsed = !group.active && collapsed.includes(group.id)
          return (
            <div key={group.id} className={styles.group} data-collapsed={isCollapsed}>
              <button
                type="button"
                className={styles.groupToggle}
                aria-expanded={!isCollapsed}
                aria-controls={`nav-group-${group.id}`}
                aria-disabled={group.active || undefined}
                title={group.active ? '当前页面所在分组保持展开' : undefined}
                onClick={() => onToggleGroup(group.id, group.active)}
              >
                <span>{group.label}</span>
                <Icon name="chevron" size={14} className={styles.chevron} />
              </button>
              <ul id={`nav-group-${group.id}`} className={styles.items}>
                {group.items.map(item => (
                  <li key={item.id}>
                    <a href={item.href} className={styles.item} aria-current={item.active ? 'page' : undefined} title={item.label} onClick={onCloseDrawer}>
                      <Icon name={item.icon} size={17} className={styles.itemIcon} />
                      <span className={styles.itemLabel}>{item.label}</span>
                      {item.preview && <span className={styles.preview}>预览</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </nav>
      <div className={styles.account}>
        <i aria-hidden="true">{avatarChar(user.nickname)}</i>
        <div className={styles.accountText}>
          <b>{user.nickname}</b>
          <small>{roleName}</small>
        </div>
        <button type="button" className={styles.logout} title="退出登录" onClick={onLogout}>
          退出
        </button>
      </div>
    </aside>
  </>
}

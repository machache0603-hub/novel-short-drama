import type { ApiUser } from '../../../api/user'
import { useDashboard } from '../logic/useDashboard'
import AlertBell from './AlertBell'
import CommandPalette from './CommandPalette'
import PageOutlet from './PageOutlet'
import Sidebar from './Sidebar'
import ThemeSwitch from './ThemeSwitch'
import Topbar from './Topbar'
import styles from '../styles/shell.module.css'

interface Props {
  user: ApiUser
  onLogout: () => void
}

export default function DashboardShell({ user, onLogout }: Props) {
  const { route, page, allowed, roleName, nav, sidebar, palette, ops, alerts, alertBadge } = useDashboard()
  return (
    <div className={styles.shell}>
      <Sidebar
        nav={nav}
        collapsed={sidebar.collapsed}
        onToggleGroup={sidebar.toggleGroup}
        drawerOpen={sidebar.drawerOpen}
        onCloseDrawer={sidebar.closeDrawer}
        onDrawerKeyDown={sidebar.onDrawerKeyDown}
        setDrawerEl={sidebar.setDrawerEl}
        user={user}
        roleName={roleName}
        onLogout={onLogout}
      />
      <div className={styles.column} inert={sidebar.drawerOpen}>
        <Topbar drawerOpen={sidebar.drawerOpen} onOpenDrawer={sidebar.openDrawer} setMenuButtonEl={sidebar.setMenuButtonEl} onOpenPalette={palette.show} pageLabel={page.def.label}>
          <AlertBell alerts={alerts} badge={alertBadge} loading={ops.loading} updatedAt={ops.snapshot.updatedAt} onRefresh={ops.refresh} />
          <ThemeSwitch />
        </Topbar>
        <main id="admin-main" className={styles.main} data-layout={route.page === 'doubao-accounts' ? 'fixed' : undefined}>
          <div className={styles.content}>
            <PageOutlet route={route} allowed={allowed} user={user} ops={ops} />
          </div>
        </main>
      </div>
      {palette.open && (
        <CommandPalette
          query={palette.query}
          results={palette.results}
          activeIndex={palette.activeIndex}
          onChange={palette.changeQuery}
          onInputKeyDown={palette.onInputKeyDown}
          onChoose={palette.choose}
          onHover={palette.hover}
          onCancel={palette.onCancel}
          onBackdropClick={palette.onBackdropClick}
          setDialogEl={palette.setDialogEl}
        />
      )}
    </div>
  )
}

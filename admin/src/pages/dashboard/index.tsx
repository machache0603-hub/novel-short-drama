import type { ApiUser } from '../../api/user'
import ConfirmDialog from '../../components/ConfirmDialog'
import DashboardSidebar from './components/DashboardSidebar'
import OverviewPanel from './components/OverviewPanel'
import UsersPanel from './components/UsersPanel'
import SettingsPage from './settings'
import SystemMonitorPage from './system-monitor'
import AccountSettingsPage from './account-settings'
import DoubaoAccountsPage from './doubao-accounts'
import ModelRoutesPage from './model-routes'
import UsageRecordsPage from './usage-records'
import VideoApiPage from './video-api'
import { useDashboard } from './logic/useDashboard'
import styles from './styles/dashboard.module.css'

interface DashboardPageProps {
  user: ApiUser
  onLogout: () => void
}

export default function DashboardPage({ user, onLogout }: DashboardPageProps) {
  const dashboard = useDashboard(user)

  return (
    <div className={styles.shell}>
      <DashboardSidebar
        tab={dashboard.tab}
        onSelect={dashboard.setTab}
        user={user}
        onLogout={onLogout}
      />
      <main className={`${styles.main} ${dashboard.tab === 'doubao-accounts' ? styles.fixedMain : ''}`}>
        {dashboard.tab === 'overview' && <OverviewPanel dashboard={dashboard} />}
        {dashboard.tab === 'usage-records' && <UsageRecordsPage />}
        {dashboard.tab === 'users' && <UsersPanel dashboard={dashboard} currentUserID={user.id} />}
        {dashboard.tab === 'system-monitor' && <SystemMonitorPage />}
        {dashboard.tab === 'settings' && <SettingsPage />}
        {dashboard.tab === 'account-settings' && <AccountSettingsPage tab={dashboard.accountTab} onSelect={dashboard.navigateAccount} />}
        {dashboard.tab === 'doubao-accounts' && <DoubaoAccountsPage />}
        {dashboard.tab === 'model-routes' && <ModelRoutesPage />}
        {dashboard.tab === 'video-api' && <VideoApiPage />}
      </main>
      {dashboard.confirm && (
        <ConfirmDialog
          title={dashboard.confirm.title}
          body={dashboard.confirm.body}
          confirmText={dashboard.confirm.confirmText}
          danger={dashboard.confirm.danger}
          busy={dashboard.busy}
          onCancel={dashboard.cancelConfirm}
          onConfirm={dashboard.confirmChange}
        />
      )}
      {dashboard.toast && (
        <div className={styles.toast} role="status">
          {dashboard.toast}
        </div>
      )}
    </div>
  )
}

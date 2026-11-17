import type { ApiUser } from '../../../api/user'
import EmptyState from '../../../components/EmptyState'
import { navigate } from '../../../hooks/useAdminRoute'
import type { AdminRoute } from '../../../utils/adminRoutes'
import type { useOpsSnapshot } from '../logic/useOpsSnapshot'
import AdminRolesPage from '../admin-roles'
import AnnouncementsPage from '../announcements'
import AuditLogsPage from '../audit-logs'
import DoubaoAccountsPage from '../doubao-accounts'
import FinancePage from '../finance'
import ModelRoutesPage from '../model-routes'
import BillingPricesPage from '../billing'
import OverviewPage from '../overview'
import ProvidersPage from '../providers'
import SettingsPage from '../settings'
import SystemMonitorPage from '../system-monitor'
import UsageRecordsPage from '../usage-records'
import UsersPage from '../users'
import VideoApiPage from '../video-api'
import WalletPage from '../wallet'

interface Props {
  route: AdminRoute
  allowed: boolean
  user: ApiUser
  ops: ReturnType<typeof useOpsSnapshot>
}

export default function PageOutlet({ route, allowed, user, ops }: Props) {
  if (!allowed) return <EmptyState kind="lock" title="没有访问权限" description="当前角色未包含查看此页面的权限，请联系超级管理员在「管理员与权限」中调整。" />
  return <>
    {route.page === 'overview' && <OverviewPage ops={ops} />}
    {route.page === 'finance' && <FinancePage />}
    {route.page === 'users' && <UsersPage currentUserID={user.id} />}
    {route.page === 'wallet' && <WalletPage />}
    {route.page === 'usage-records' && <UsageRecordsPage key={route.query} query={route.query} />}
    {route.page === 'announcements' && <AnnouncementsPage />}
    {route.page === 'providers' && <ProvidersPage tab={route.tab ?? 'image'} onSelect={tab => navigate('providers', tab)} />}
    {route.page === 'model-routes' && <ModelRoutesPage />}
    {route.page === 'billing' && <BillingPricesPage key={route.query} query={route.query} />}
    {route.page === 'video-api' && <VideoApiPage />}
    {route.page === 'doubao-accounts' && <DoubaoAccountsPage />}
    {route.page === 'settings' && <SettingsPage tab={route.tab ?? 'concurrency'} onSelect={tab => navigate('settings', tab)} />}
    {route.page === 'system-monitor' && <SystemMonitorPage />}
    {route.page === 'audit-logs' && <AuditLogsPage />}
    {route.page === 'admin-roles' && <AdminRolesPage currentUserID={user.id} tab={route.tab ?? 'roles'} onSelect={tab => navigate('admin-roles', tab)} />}
  </>
}

import type { ApiUser } from '../../api/user'
import { PermissionsContext, usePermissionLoader } from '../../hooks/usePermissions'
import DashboardShell from './components/DashboardShell'
import PermissionError from './components/PermissionError'

interface DashboardPageProps {
  user: ApiUser
  onLogout: () => void
}

// 先读取当前管理员权限再渲染外壳，避免侧栏入口闪现后消失；读取失败时不按全部权限放行。
export default function DashboardPage({ user, onLogout }: DashboardPageProps) {
  const { state, retry } = usePermissionLoader()
  if (!state) return <div className="app-boot">正在进入管理工作站…</div>
  if (state.status === 'error') return <PermissionError message={state.message} onRetry={retry} onLogout={onLogout} />
  return (
    <PermissionsContext value={state.permissions}>
      <DashboardShell user={user} onLogout={onLogout} />
    </PermissionsContext>
  )
}

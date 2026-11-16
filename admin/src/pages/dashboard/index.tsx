import type { ApiUser } from '../../api/user'
import { PermissionsContext, usePermissionLoader } from '../../hooks/usePermissions'
import DashboardShell from './components/DashboardShell'

interface DashboardPageProps {
  user: ApiUser
  onLogout: () => void
}

// 先读取当前管理员权限（未接入时按全部权限），再渲染外壳，避免侧栏入口闪现后消失。
export default function DashboardPage({ user, onLogout }: DashboardPageProps) {
  const permissions = usePermissionLoader()
  if (!permissions) return <div className="app-boot">正在进入管理工作站…</div>
  return (
    <PermissionsContext value={permissions}>
      <DashboardShell user={user} onLogout={onLogout} />
    </PermissionsContext>
  )
}

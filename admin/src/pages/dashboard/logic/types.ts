import type { AdminUser } from '../../../api/admin'

export type DashboardTab = 'overview' | 'users' | 'settings' | 'account-settings' | 'model-routes' | 'system-monitor' | 'usage-records' | 'video-api' | 'cookie-management'

// 用户表筛选片:全部 / 管理员 / 已停用
export type UserChip = 'all' | 'admin' | 'disabled'

// 危险操作确认弹窗的内容与目标状态
export interface ConfirmState {
  user: AdminUser
  role: AdminUser['role']
  status: AdminUser['status']
  title: string
  body: string
  confirmText: string
  danger: boolean
}

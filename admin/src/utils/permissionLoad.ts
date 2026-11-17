// 当前管理员权限的读取结果换算。前端只据此隐藏入口或禁用按钮，真正的授权始终由后端逐个接口校验。
import { errorMessage, isNotIntegrated } from '../api/http.ts'
import type { MyPermissions } from '../api/permissions'
import { legacyPermissions, type PermissionSet } from './permissionCatalog.ts'

export type PermissionLoad =
  | { status: 'ready'; permissions: PermissionSet }
  | { status: 'error'; message: string }

/** 服务端确认的权限。superAdmin 只接受严格的 true；mode=uniform 表示尚无角色系统、所有管理员同权。 */
export function permissionsFromRemote(value: MyPermissions): PermissionSet {
  return {
    source: 'remote',
    superAdmin: value.superAdmin === true,
    roleName: value.roleName || '管理员',
    granted: new Set(Array.isArray(value.permissions) ? value.permissions : []),
  }
}

/**
 * 读取失败时的处理边界：
 * - 只有“接口未接入”（纯文本 404/405 或 501）沿用旧版全部权限显示。后端对 /api/admin/ 前缀先校验管理员身份
 *   再匹配路由，这类响应只会出现在已验证的管理员会话上，用于兼容尚未包含该接口的后端。
 * - 401、403、500、网络异常和超时一律不授予任何权限，显示错误并允许重试。
 */
export function permissionsFromFailure(error: unknown, timedOut: boolean): PermissionLoad {
  if (!timedOut && isNotIntegrated(error)) return { status: 'ready', permissions: legacyPermissions }
  return { status: 'error', message: timedOut ? '读取管理员权限超时' : errorMessage(error, '无法读取管理员权限') }
}

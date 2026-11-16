// 当前管理员的权限：外壳加载一次后经 Context 下发，页面用 can(key) 隐藏入口或禁用写操作。
import { createContext, useContext, useEffect, useState } from 'react'
import { fetchMyPermissions } from '../api/permissions'
import { hasPermission, legacyPermissions, type PermissionSet } from '../utils/permissionCatalog'

export const PermissionsContext = createContext<PermissionSet>(legacyPermissions)

const LOAD_TIMEOUT_MS = 8000

export function usePermissionLoader() {
  const [permissions, setPermissions] = useState<PermissionSet | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort('timeout'), LOAD_TIMEOUT_MS)
    fetchMyPermissions(controller.signal)
      .then(value => {
        if (controller.signal.aborted) return
        setPermissions({
          source: 'remote', superAdmin: value.superAdmin, roleName: value.roleName || '管理员',
          granted: new Set(Array.isArray(value.permissions) ? value.permissions : []),
        })
      })
      .catch(() => {
        // 未接入（404/405/501）、超时或读取失败都按全部权限显示；写操作仍由后端校验。
        if (controller.signal.aborted && controller.signal.reason !== 'timeout') return
        setPermissions(legacyPermissions)
      })
      .finally(() => window.clearTimeout(timer))
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [])
  return permissions
}

export function usePermissions() {
  const set = useContext(PermissionsContext)
  return { can: (key: string) => hasPermission(set, key), permissions: set }
}

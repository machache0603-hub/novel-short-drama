// 当前管理员的权限：外壳加载一次后经 Context 下发，页面用 can(key) 隐藏入口或禁用写操作。
import { createContext, useContext, useEffect, useState } from 'react'
import { fetchMyPermissions } from '../api/permissions'
import { hasPermission, legacyPermissions, type PermissionSet } from '../utils/permissionCatalog'
import { permissionsFromFailure, permissionsFromRemote, type PermissionLoad } from '../utils/permissionLoad'

export const PermissionsContext = createContext<PermissionSet>(legacyPermissions)

const LOAD_TIMEOUT_MS = 8000

export function usePermissionLoader() {
  const [state, setState] = useState<PermissionLoad | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort('timeout'), LOAD_TIMEOUT_MS)
    fetchMyPermissions(controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setState({ status: 'ready', permissions: permissionsFromRemote(value) })
      })
      .catch(error => {
        const timedOut = controller.signal.aborted && controller.signal.reason === 'timeout'
        if (controller.signal.aborted && !timedOut) return
        // 只有“接口未接入”沿用旧版显示；401/403/500、网络异常与超时不授予权限（见 permissionLoad.ts）。
        setState(permissionsFromFailure(error, timedOut))
      })
      .finally(() => window.clearTimeout(timer))
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [attempt])
  function retry() {
    setState(null)
    setAttempt(value => value + 1)
  }
  return { state, retry }
}

export function usePermissions() {
  const set = useContext(PermissionsContext)
  return { can: (key: string) => hasPermission(set, key), permissions: set }
}

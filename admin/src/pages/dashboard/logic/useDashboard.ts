// 管理后台外壳主 hook：路由、权限、侧栏与抽屉、快速跳转、运营快照与告警。
import { useEffect } from 'react'
import { useAdminRoute } from '../../../hooks/useAdminRoute'
import { useMediaQuery } from '../../../hooks/useMediaQuery'
import { usePermissions } from '../../../hooks/usePermissions'
import { buildNav, currentPageInfo, paletteEntries } from './navModel'
import { alertCount, deriveAlerts } from './opsAlerts'
import { useCommandPalette } from './useCommandPalette'
import { useOpsSnapshot } from './useOpsSnapshot'
import { useSidebar } from './useSidebar'

export function useDashboard() {
  const { route } = useAdminRoute()
  const { can, permissions } = usePermissions()
  const isPhone = useMediaQuery('(max-width: 640px)')
  const sidebar = useSidebar(isPhone)
  const palette = useCommandPalette(paletteEntries(can))
  const ops = useOpsSnapshot({ pool: can('doubao.view'), routes: can('routes.view'), monitor: can('monitor.view'), usage: can('usage.view') })
  const alerts = deriveAlerts(ops.snapshot)
  const page = currentPageInfo(route)

  useEffect(() => {
    document.title = `${page.tab ? `${page.tab.label} · ` : ''}${page.def.label} · 漫剧造梦场管理后台`
  }, [page.def.label, page.tab])

  return {
    route,
    page,
    allowed: can(page.def.permission),
    roleName: permissions.roleName,
    nav: buildNav(route, can),
    sidebar,
    palette,
    ops,
    alerts,
    alertBadge: alertCount(alerts),
  }
}

export type DashboardController = ReturnType<typeof useDashboard>

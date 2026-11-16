// 侧栏与快速跳转的数据模型：按权限过滤页面，生成分组、子页条目与搜索结果。
import { groupLabel, navGroups, pageDef, pages, routeHash, type AdminRoute, type IconName, type NavGroupId, type PageId } from '../../../utils/adminRoutes.ts'

export interface NavItem {
  id: PageId
  label: string
  href: string
  icon: IconName
  preview: boolean
  active: boolean
}

export interface NavGroupView {
  id: NavGroupId
  label: string
  active: boolean
  items: NavItem[]
}

export function buildNav(route: AdminRoute, can: (key: string) => boolean): NavGroupView[] {
  return navGroups.map(group => {
    const items = pages.filter(page => page.group === group.id && can(page.permission)).map(page => ({
      id: page.id, label: page.label, href: routeHash(page.id), icon: page.icon, preview: Boolean(page.preview), active: page.id === route.page,
    }))
    return { id: group.id, label: group.label, active: items.some(item => item.active), items }
  }).filter(group => group.items.length > 0)
}

export interface PaletteEntry {
  key: string
  label: string
  detail: string
  href: string
  icon: IconName
  terms: string
}

export function paletteEntries(can: (key: string) => boolean): PaletteEntry[] {
  return pages.filter(page => can(page.permission)).flatMap(page => {
    const group = groupLabel(page.group)
    const base: PaletteEntry = {
      key: page.id, label: page.label, detail: page.preview ? `${group} · 预览` : group, href: routeHash(page.id), icon: page.icon,
      terms: [page.label, group, page.description, ...page.keywords].join(' ').toLocaleLowerCase(),
    }
    const tabs = (page.tabs ?? []).map(tab => ({
      key: `${page.id}/${tab.id}`, label: `${page.label} · ${tab.label}`, detail: group, href: routeHash(page.id, tab.id), icon: page.icon,
      terms: [page.label, tab.label, group, ...(tab.keywords ?? [])].join(' ').toLocaleLowerCase(),
    }))
    return [base, ...tabs]
  })
}

// 页面名称前缀命中优先，其次名称包含，再次关键词与说明命中。
export function filterPalette(entries: PaletteEntry[], query: string): PaletteEntry[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return entries
  const scored = entries.flatMap(entry => {
    if (!terms.every(term => entry.terms.includes(term))) return []
    const label = entry.label.toLocaleLowerCase()
    const score = label.startsWith(terms[0]) ? 0 : label.includes(terms[0]) ? 1 : 2
    return [{ entry, score }]
  })
  return scored.sort((a, b) => a.score - b.score).map(item => item.entry)
}

export function currentPageInfo(route: AdminRoute) {
  const def = pageDef(route.page)
  return { def, group: groupLabel(def.group), tab: def.tabs?.find(tab => tab.id === route.tab) }
}

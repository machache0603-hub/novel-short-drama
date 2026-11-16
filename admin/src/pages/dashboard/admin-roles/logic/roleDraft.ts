// 角色编辑草稿与权限矩阵（纯函数）。
import type { AdminRole } from '../../../../api/permissions'
import { allPermissions, permissionGroups } from '../../../../utils/permissionCatalog.ts'

export interface RoleDraft {
  id: string | null
  name: string
  description: string
  permissions: string[]
  revision: number
}

export const newRoleDraft: RoleDraft = { id: null, name: '', description: '', permissions: ['overview.view'], revision: 0 }

export function draftFromRole(role: AdminRole): RoleDraft {
  return { id: role.id, name: role.name, description: role.description, permissions: role.permissions.filter(key => allPermissions.includes(key)), revision: role.revision }
}

export function togglePermission(draft: RoleDraft, key: string, checked: boolean): RoleDraft {
  const set = new Set(draft.permissions)
  if (checked) set.add(key)
  else set.delete(key)
  // 写操作依赖查看权限：勾选任一动作时自动勾选所在页面的查看权限。
  const group = permissionGroups.find(item => item.items.some(entry => entry.key === key))
  const viewKey = group?.items[0]?.key
  if (checked && viewKey && viewKey !== key) set.add(viewKey)
  if (!checked && viewKey === key) group?.items.forEach(entry => set.delete(entry.key))
  return { ...draft, permissions: allPermissions.filter(item => set.has(item)) }
}

export function setGroup(draft: RoleDraft, groupId: string, checked: boolean): RoleDraft {
  const keys = permissionGroups.find(group => group.id === groupId)?.items.map(item => item.key) ?? []
  const set = new Set(draft.permissions)
  keys.forEach(key => { if (checked) set.add(key); else set.delete(key) })
  return { ...draft, permissions: allPermissions.filter(item => set.has(item)) }
}

export function groupState(draft: RoleDraft, groupId: string) {
  const keys = permissionGroups.find(group => group.id === groupId)?.items.map(item => item.key) ?? []
  const count = keys.filter(key => draft.permissions.includes(key)).length
  return { count, total: keys.length, all: count === keys.length, none: count === 0 }
}

export function roleIssue(draft: RoleDraft, roles: AdminRole[]): string {
  const name = draft.name.trim()
  if (!name) return '请填写角色名称。'
  if (name.length > 30) return '角色名称最多 30 个字。'
  if (roles.some(role => role.id !== draft.id && role.name.trim() === name)) return '已有同名角色，请换一个名称。'
  if (!draft.permissions.length) return '请至少勾选一个权限点。'
  return ''
}

export function sameDraft(a: RoleDraft, b: RoleDraft | null) {
  return !!b && a.name === b.name && a.description === b.description && a.permissions.join() === b.permissions.join()
}

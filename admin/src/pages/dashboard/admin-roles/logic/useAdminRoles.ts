// 管理员与权限主 hook（契约接口，后端未实现时显示「后端未接入」）。
// 角色保存带 revision，冲突时保留草稿；不能修改自己的角色，避免误把自己锁在后台外。
import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage, isNotIntegrated } from '../../../../api/http'
import { assignAdminRole, createRole, deleteRole, listAdmins, listRoles, updateRole, type AdminMember, type AdminRole } from '../../../../api/permissions'
import { usePermissions } from '../../../../hooks/usePermissions'
import { draftFromRole, groupState, newRoleDraft, roleIssue, sameDraft, setGroup, togglePermission, type RoleDraft } from './roleDraft'

export function useAdminRoles(currentUserID: number) {
  const { can } = usePermissions()
  const [roles, setRoles] = useState<AdminRole[]>([])
  const [admins, setAdmins] = useState<AdminMember[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [notIntegrated, setNotIntegrated] = useState(false)
  const [draft, setDraft] = useState<RoleDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [deleting, setDeleting] = useState<AdminRole | null>(null)
  const [assignments, setAssignments] = useState<Record<number, string>>({})
  const [assigning, setAssigning] = useState(0)
  const lastRequest = useRef({ signature: '', id: '' })

  async function fetchAll() {
    const [roleList, adminList] = await Promise.all([listRoles(), listAdmins()])
    setRoles(roleList.list)
    setAdmins(adminList.list)
    setNotIntegrated(false)
    return roleList.list
  }

  useEffect(() => {
    let alive = true
    Promise.all([listRoles(), listAdmins()])
      .then(([roleList, adminList]) => {
        if (!alive) return
        setRoles(roleList.list)
        setAdmins(adminList.list)
        const first = roleList.list[0]
        if (first) setDraft(draftFromRole(first))
      })
      .catch(reason => {
        if (!alive) return
        if (isNotIntegrated(reason)) setNotIntegrated(true)
        else setError(errorMessage(reason, '角色读取失败'))
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  async function reload() {
    setLoading(true); setError('')
    try { await fetchAll() }
    catch (reason) {
      if (isNotIntegrated(reason)) setNotIntegrated(true)
      else setError(errorMessage(reason, '角色读取失败'))
    } finally { setLoading(false) }
  }

  const selectedRole = draft?.id ? roles.find(role => role.id === draft.id) ?? null : null
  const locked = Boolean(selectedRole?.superAdmin) || !can('roles.edit')

  async function save() {
    if (!draft || saving || locked) return
    const issue = roleIssue(draft, roles)
    if (issue) { setFormError(issue); return }
    setSaving(true); setFormError('')
    const input = { name: draft.name.trim(), description: draft.description.trim(), permissions: draft.permissions }
    try {
      if (draft.id) {
        const saved = await updateRole(draft.id, input, draft.revision)
        setDraft(draftFromRole(saved))
      } else {
        const signature = JSON.stringify(input)
        if (lastRequest.current.signature !== signature) lastRequest.current = { signature, id: crypto.randomUUID() }
        const saved = await createRole(input, lastRequest.current.id)
        setDraft(draftFromRole(saved))
      }
      await fetchAll()
      setMessage('角色已保存，新权限在管理员下次请求时生效。')
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setFormError('角色已被其他管理员修改。当前勾选已保留，请记下后点击「放弃修改」读取最新版本。')
      else setFormError(errorMessage(reason, '保存失败，请重试'))
    } finally { setSaving(false) }
  }

  async function confirmDelete() {
    if (!deleting || saving) return
    setSaving(true)
    try {
      await deleteRole(deleting.id, deleting.revision)
      const list = await fetchAll()
      setDraft(list[0] ? draftFromRole(list[0]) : null)
      setMessage(`角色「${deleting.name}」已删除。`)
      setDeleting(null)
    } catch (reason) {
      setError(errorMessage(reason, '删除失败，请刷新后重试'))
      setDeleting(null)
    } finally { setSaving(false) }
  }

  async function assign(member: AdminMember) {
    const roleId = assignments[member.userId]
    if (!roleId || roleId === member.roleId || assigning) return
    setAssigning(member.userId); setError('')
    try {
      await assignAdminRole(member.userId, roleId, member.revision)
      await fetchAll()
      setAssignments(current => { const next = { ...current }; delete next[member.userId]; return next })
      setMessage(`已更新「${member.nickname}」的角色。`)
    } catch (reason) {
      setError(errorMessage(reason, '分配失败，请刷新后重试'))
    } finally { setAssigning(0) }
  }

  const original = selectedRole ? draftFromRole(selectedRole) : null
  return {
    roles, admins, loading, error, message, notIntegrated, draft, saving, formError, deleting, assignments, assigning, selectedRole, locked,
    dirty: draft ? (draft.id ? !sameDraft(draft, original) : true) : false,
    canAssign: can('roles.assign'),
    canEdit: can('roles.edit'),
    currentUserID,
    groupState: (groupId: string) => draft ? groupState(draft, groupId) : { count: 0, total: 0, all: false, none: true },
    reload: () => void reload(),
    selectRole: (role: AdminRole) => { if (!saving) { setDraft(draftFromRole(role)); setFormError('') } },
    newRole: () => { if (!saving) { setDraft(newRoleDraft); setFormError('') } },
    discard: () => { if (selectedRole) setDraft(draftFromRole(selectedRole)); else setDraft(roles[0] ? draftFromRole(roles[0]) : null); setFormError('') },
    changeField: (key: 'name' | 'description', value: string) => { setDraft(current => current ? { ...current, [key]: value } : current); setFormError('') },
    toggle: (key: string, checked: boolean) => { setDraft(current => current ? togglePermission(current, key, checked) : current); setFormError('') },
    toggleGroup: (groupId: string, checked: boolean) => { setDraft(current => current ? setGroup(current, groupId, checked) : current); setFormError('') },
    save: () => void save(),
    askDelete: () => { if (selectedRole && !selectedRole.builtin && selectedRole.memberCount === 0) setDeleting(selectedRole) },
    cancelDelete: () => { if (!saving) setDeleting(null) },
    confirmDelete: () => void confirmDelete(),
    chooseRole: (userId: number, roleId: string) => setAssignments(current => ({ ...current, [userId]: roleId })),
    assign: (member: AdminMember) => void assign(member),
  }
}

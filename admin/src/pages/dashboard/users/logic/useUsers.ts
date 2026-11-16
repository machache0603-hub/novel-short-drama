// 用户管理主 hook：搜索 / 筛选 / 分页、授予或撤销管理权限、停用或启用（二次确认），
// 并组合余额抽屉、并发设置、只读内容查看与用户详情抽屉。
import { useEffect, useRef, useState } from 'react'
import { fetchAdminUsers, updateAdminUser } from '../../../../api/admin'
import type { AdminUser, UserListParams } from '../../../../api/admin'
import { errorMessage } from '../../../../api/http'
import { usePermissions } from '../../../../hooks/usePermissions'
import type { ConfirmState, UserChip } from './types'
import { useUserConcurrency } from './useUserConcurrency'
import { useUserContent } from './useUserContent'
import { useUserDetail } from './useUserDetail'
import { useWalletAdmin } from './useWalletAdmin'

export const PAGE_SIZE = 20
const TOAST_MS = 2400

export const userChips: { key: UserChip; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'admin', label: '管理员' },
  { key: 'disabled', label: '已停用' },
]

function chipParams(chip: UserChip): Pick<UserListParams, 'role' | 'status'> {
  if (chip === 'admin') return { role: 'admin' }
  if (chip === 'disabled') return { status: 'disabled' }
  return {}
}

export function useUsers(currentUserID: number) {
  const { can } = usePermissions()
  const [users, setUsers] = useState<AdminUser[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  const [chip, setChip] = useState<UserChip>('all')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [listError, setListError] = useState('')
  const [toast, setToast] = useState('')
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const toastTimer = useRef(0)
  const wallet = useWalletAdmin()
  const content = useUserContent()
  const concurrency = useUserConcurrency(users)
  const detail = useUserDetail()

  function showToast(message: string) {
    window.clearTimeout(toastTimer.current)
    setToast(message)
    toastTimer.current = window.setTimeout(() => setToast(''), TOAST_MS)
  }

  useEffect(() => {
    let alive = true
    fetchAdminUsers({ page: 1, pageSize: PAGE_SIZE })
      .then(first => {
        if (!alive) return
        setUsers(first.list)
        setTotal(first.total)
        setPage(first.page)
      })
      .catch(reason => { if (alive) setListError(errorMessage(reason, '用户列表读取失败')) })
      .finally(() => { if (alive) setLoading(false) })
    const timer = toastTimer
    return () => { alive = false; window.clearTimeout(timer.current) }
  }, [])

  async function loadUsers(next: { page?: number; query?: string; chip?: UserChip } = {}) {
    const target = { page: next.page ?? page, query: (next.query ?? query).trim(), chip: next.chip ?? chip }
    const data = await fetchAdminUsers({ ...chipParams(target.chip), query: target.query, page: target.page, pageSize: PAGE_SIZE })
    setUsers(data.list)
    setTotal(data.total)
    setPage(data.page)
    setListError('')
  }

  async function reloadUsers(next: { page?: number; query?: string; chip?: UserChip } = {}) {
    setBusy(true)
    try {
      await loadUsers(next)
    } catch (reason) {
      const message = errorMessage(reason, '用户列表读取失败')
      setListError(message)
      showToast(message)
    } finally {
      setBusy(false)
      setLoading(false)
    }
  }

  function askChange(item: AdminUser, action: 'role' | 'status') {
    if (item.id === currentUserID) {
      showToast('为防止失去管理权限,不能修改当前账号')
      return
    }
    if (action === 'role') {
      const promote = item.role === 'user'
      setConfirm({
        user: item,
        role: promote ? 'admin' : 'user',
        status: item.status,
        title: promote ? '授予管理权限' : '撤销管理权限',
        body: promote
          ? `授予后「${item.nickname}」可登录管理工作站并管理平台数据。`
          : `撤销后「${item.nickname}」将失去管理后台访问权限,可随时重新授予。`,
        confirmText: promote ? '设为管理' : '撤销管理',
        danger: !promote,
      })
      return
    }
    const disable = item.status === 'active'
    setConfirm({
      user: item,
      role: item.role,
      status: disable ? 'disabled' : 'active',
      title: disable ? '停用账号' : '启用账号',
      body: disable
        ? `停用后「${item.nickname}」将无法登录,已有会话立即失效。此操作可随时撤销。`
        : `启用后「${item.nickname}」可重新登录平台。`,
      confirmText: disable ? '停用账号' : '启用账号',
      danger: disable,
    })
  }

  async function confirmChange() {
    if (!confirm) return
    setBusy(true)
    try {
      await updateAdminUser(confirm.user.id, confirm.role, confirm.status)
      await loadUsers()
      const disabled = confirm.status === 'disabled' && confirm.user.status === 'active'
      setConfirm(null)
      showToast(disabled ? `已停用「${confirm.user.nickname}」,该账号会话已失效` : '用户已更新')
    } catch (reason) {
      showToast(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  // 详情抽屉里的快捷操作：先关闭抽屉，再打开对应弹窗，避免两个模态层叠。
  function fromDetail(action: 'wallet' | 'concurrency' | 'content') {
    const target = detail.user
    if (!target) return
    detail.close()
    if (action === 'wallet') wallet.openUser(target.id, target.nickname)
    else if (action === 'concurrency') concurrency.open(target)
    else content.open(target)
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const filtered = query.trim() !== '' || chip !== 'all'
  const emptyText = query.trim() ? `未找到匹配「${query.trim()}」的账号` : '没有符合条件的账号'

  return {
    users, total, totalPages, page, query, setQuery, chip, loading, busy, listError, toast, confirm, emptyText, filtered,
    wallet, content, concurrency, detail,
    permissions: {
      content: can('users.content'), concurrency: can('users.concurrency'), role: can('users.role'), status: can('users.status'),
      wallet: can('wallet.view'), adjust: can('wallet.adjust'), reconcile: can('wallet.reconcile'), usage: can('usage.view'), codes: can('wallet.view'),
    },
    searchUsers: () => void reloadUsers({ page: 1 }),
    refresh: () => void reloadUsers(),
    selectChip: (next: UserChip) => {
      setChip(next)
      void reloadUsers({ page: 1, chip: next })
    },
    gotoPage: (p: number) => {
      if (p >= 1 && p <= totalPages && p !== page) void reloadUsers({ page: p })
    },
    clearSearch: () => {
      setQuery('')
      setChip('all')
      void reloadUsers({ page: 1, query: '', chip: 'all' })
    },
    askChange,
    confirmChange: () => void confirmChange(),
    cancelConfirm: () => setConfirm(null),
    openDetail: (item: AdminUser) => detail.open(item, { wallet: can('wallet.view'), usage: can('usage.view') }),
    fromDetail,
  }
}

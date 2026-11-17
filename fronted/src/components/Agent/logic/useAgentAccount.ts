import { useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { AgentAccountContext } from './accountContext'
import { isAdminView } from '../../../utils/adminView'
import { useWallet } from '../../Wallet/logic/useWallet'
import { useCopyText } from './useCopyText'
import type { MyModels } from './useMyModels'

interface Options {
  /** “我的模型”作为设置页的一个分类，状态与保存仍由 useMyModels 管理。 */
  models: Pick<MyModels, 'show' | 'hide' | 'busy' | 'form' | 'cancelForm'>
  closeOtherMenus: () => void
  requestLeave?: (action: () => void) => void
}
export type AccountPage = 'profile' | 'settings' | 'models' | 'logout'
const TITLES: Record<AccountPage, string> = { profile: '个人信息', settings: '通用设置', models: '我的模型', logout: '退出登录' }

// 账户菜单向上展开；个人信息、通用设置与我的模型合成一个设置页（左侧分类，窄面板为顶部分段），余额沿用共享面板。
export function useAgentAccount(options: Options) {
  const source = useContext(AgentAccountContext)
  const viewOnly = isAdminView()
  const user = viewOnly ? null : source?.user
  const [menuOpen, setMenuOpen] = useState(false)
  const [page, setPage] = useState<AccountPage | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const menu = useRef<HTMLDivElement | null>(null)
  // 关闭设置后回到打开它的按钮（账户按钮或模型按钮）。
  const returnTo = useRef<HTMLElement | null>(null)
  const wallet = useWallet()
  const copy = useCopyText()
  const name = viewOnly ? '只读代看' : user?.nickname || '我的账户'
  const subtitle = viewOnly ? '账户操作受限' : user?.email || user?.phone || '漫剧造梦场'
  const initial = Array.from(name.trim())[0] || '我'
  const created = user?.createdAt ? new Date(user.createdAt) : null
  const fields = [
    { label: '昵称', value: user?.nickname || '—' },
    { label: '邮箱', value: user?.email || '未绑定' },
    { label: '手机号', value: user?.phone || '未绑定' },
    { label: '账户身份', value: user?.role === 'admin' ? '管理员' : '用户' },
    { label: '注册时间', value: created && !Number.isNaN(created.getTime()) ? created.toLocaleDateString('zh-CN') : '—' },
  ]
  function restoreFocus() {
    const target = returnTo.current?.isConnected ? returnTo.current : trigger.current
    returnTo.current = null
    requestAnimationFrame(() => { if (target?.isConnected) target.focus() })
  }
  const setDialog = useCallback((el: HTMLElement | null) => { el?.querySelector<HTMLElement>('button')?.focus() }, [])
  function closeMenu(focus = true) { setMenuOpen(false); if (focus) restoreFocus() }
  function toggleMenu() { options.closeOtherMenus(); setMenuOpen(value => !value) }
  // 切换设置分类：离开“我的模型”时收起其表单；保存进行中不切换。
  function show(next: AccountPage, back?: HTMLElement | null) {
    if (viewOnly && next !== 'settings') return
    if (options.models.busy) return
    if (back !== undefined) returnTo.current = back
    closeMenu(false)
    if (next === 'models') { if (page !== 'models') options.models.show() }
    else if (page === 'models') options.models.hide()
    setPage(next)
  }
  function closePage() {
    if (options.models.busy) return
    if (page === 'models') options.models.hide()
    setPage(null); restoreFocus()
  }
  function showModels(back?: HTMLElement | null) { show('models', back ?? null) }
  function showWallet() { if (!viewOnly) { closeMenu(false); wallet.show() } }
  function closeWallet() { wallet.close(); if (!wallet.busy) restoreFocus() }
  function confirmLogout() {
    if (viewOnly || !source) return
    setPage(null)
    if (options.requestLeave) options.requestLeave(source.onLogout)
    else source.onLogout()
  }
  useEffect(() => {
    if (!menuOpen) return
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const outside = (event: PointerEvent | FocusEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-agent-account]')) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside) }
  }, [menuOpen])
  useEffect(() => {
    if (!wallet.open) return
    return restoreFocus
  }, [wallet.open])
  function menuKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); return }
    if (event.key === 'Tab') { closeMenu(false); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
    items[next]?.focus()
  }
  function dialogKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePage(); return }
    if (event.key !== 'Tab') return
    event.stopPropagation()
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')).filter(item => item.getClientRects().length > 0)
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  function escape() {
    if (wallet.open) { closeWallet(); return true }
    if (page === 'models' && options.models.form) { options.models.cancelForm(); return true }
    if (page) { closePage(); return true }
    if (menuOpen) { closeMenu(); return true }
    return false
  }
  return {
    available: !!source, viewOnly, name, subtitle, initial, fields, menuOpen, page,
    title: page ? TITLES[page] : '',
    tabs: (viewOnly ? ['settings'] as const : ['profile', 'settings', 'models'] as const).map(id => ({ id, label: id === 'settings' ? '通用' : TITLES[id], icon: id === 'profile' ? 'person' : id === 'models' ? 'models' : 'settings', current: page === id })),
    showTab: (id: AccountPage) => show(id),
    theme: source?.theme ?? 'dark', toggleTheme: source?.onToggleTheme,
    inviteCode: user?.inviteCode, copied: copy.copied, copyInvite: () => { if (user?.inviteCode) void copy.copy(user.inviteCode) },
    toggleMenu, closeMenu, closePage, showProfile: () => show('profile'), showSettings: () => show('settings'),
    askLogout: () => show('logout'), confirmLogout, showModels, showWallet,
    wallet: { ...wallet, close: closeWallet }, escape, menuKey, dialogKey,
    setTrigger: (el: HTMLButtonElement | null) => { trigger.current = el },
    setMenu: (el: HTMLDivElement | null) => { menu.current = el },
    setDialog,
  }
}
export type AgentAccountController = ReturnType<typeof useAgentAccount>

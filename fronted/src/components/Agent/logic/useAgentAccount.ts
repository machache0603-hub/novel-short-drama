import { useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { AgentAccountContext } from './accountContext'
import { isAdminView } from '../../../utils/adminView'
import { useWallet } from '../../Wallet/logic/useWallet'
import { useCopyText } from './useCopyText'

interface Options {
  modelsOpen: boolean
  showModels: () => void
  closeOtherMenus: () => void
  requestLeave?: (action: () => void) => void
}
type AccountPage = 'profile' | 'settings' | 'logout' | null

// 账户菜单向上展开，复用应用会话、模型管理与余额面板。
export function useAgentAccount(options: Options) {
  const source = useContext(AgentAccountContext)
  const viewOnly = isAdminView()
  const user = viewOnly ? null : source?.user
  const [menuOpen, setMenuOpen] = useState(false)
  const [page, setPage] = useState<AccountPage>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const menu = useRef<HTMLDivElement | null>(null)
  const modelsFromAccount = useRef(false)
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
  function restoreFocus() { requestAnimationFrame(() => { if (trigger.current?.isConnected) trigger.current.focus() }) }
  const setDialog = useCallback((el: HTMLElement | null) => { el?.querySelector<HTMLElement>('button')?.focus() }, [])
  function closeMenu(focus = true) { setMenuOpen(false); if (focus) restoreFocus() }
  function toggleMenu() { options.closeOtherMenus(); setMenuOpen(value => !value) }
  function show(next: AccountPage) { closeMenu(false); setPage(next) }
  function closePage() { setPage(null); restoreFocus() }
  function showModels() {
    if (viewOnly) return
    closeMenu(false); setPage(null); modelsFromAccount.current = true; options.showModels()
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-label="我的模型"] button')?.focus())
  }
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
    if (!options.modelsOpen || !modelsFromAccount.current) return
    return () => { modelsFromAccount.current = false; restoreFocus() }
  }, [options.modelsOpen])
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
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled)'))
    const first = items[0], last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  function escape() {
    if (wallet.open) { closeWallet(); return true }
    if (page) { closePage(); return true }
    if (menuOpen) { closeMenu(); return true }
    return false
  }
  return {
    available: !!source, viewOnly, name, subtitle, initial, fields, menuOpen, page,
    title: page === 'profile' ? '个人信息' : page === 'logout' ? '退出登录' : '设置',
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

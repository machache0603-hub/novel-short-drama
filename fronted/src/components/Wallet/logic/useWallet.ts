import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { getWallet, redeemWallet, type Usage, type WalletAccount } from '../../../api/wallet'
import { acceptWalletAccount, subscribeBalanceChange, useBalanceFeed } from '../../../hooks/useBalanceFeed'
import { refundLabel } from '../../../utils/billing'
// 余额由共享源推送（服务器余额变动时更新），不再定时读取完整钱包；流水与扣费明细在打开面板时读取，
// 面板打开期间余额变化会重新读取明细。
export function useWallet() {
 const feed = useBalanceFeed()
 const [open, setOpen] = useState(false)
 const [detail, setDetail] = useState<WalletAccount | null>(null)
 const [code, setCode] = useState('')
 const [busy, setBusy] = useState(false)
 const [message, setMessage] = useState('')
 const pending = useRef(false)
 const generation = useRef(0)
 const load = useCallback(async () => {
  if (pending.current) return
  const version = ++generation.current
  pending.current = true; setBusy(true); setMessage('')
  try { const data = await getWallet(); if (version === generation.current) { setDetail(data); acceptWalletAccount(data) } }
  catch (e) { if (version === generation.current) setMessage(e instanceof Error ? e.message : '加载失败') }
  finally { pending.current = false; if (version === generation.current) setBusy(false) }
 }, [])
 useEffect(() => open ? subscribeBalanceChange(() => { void load() }) : undefined, [open, load])
 const show = () => { setOpen(true); void load() }
 const close = () => { if (!pending.current) setOpen(false) }
 const redeem = async () => {
  if (pending.current || !code.trim()) return
  ++generation.current
  pending.current = true; setBusy(true); setMessage('')
  try { const data = await redeemWallet(code.trim()); setDetail(data); acceptWalletAccount(data); setCode(''); setMessage('兑换成功，余额已更新') }
  catch (e) { setMessage(e instanceof Error ? e.message : '兑换失败') }
  finally { pending.current = false; setBusy(false) }
 }
 // 余额数字以推送为准，明细来自最近一次读取。
 const account: WalletAccount | null = feed.balance ? { entries: [], charges: [], ...detail, ...feed.balance } : detail
 const syncError = feed.error && !feed.live
 // 加载时关闭按钮可能禁用，先聚焦弹层本身，避免 Esc 落到下层助手。
 const setPanelEl = useCallback((el: HTMLElement | null) => { (el?.querySelector<HTMLElement>('button:not(:disabled)') ?? el)?.focus() }, [])
 const onKeyDown = (e: KeyboardEvent) => {
  e.stopPropagation()
  if (e.key === 'Escape') { close(); return }
  if (e.key === 'Tab') {
   const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]'))
   const first = items[0], last = items.at(-1)
   if (!first) { e.preventDefault(); return }
   if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
   else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
  }
 }
 const reviewCount = account?.unpricedReviewCount ?? 0
 const reviewNotice = reviewCount > 0 ? `${reviewCount} 笔已结束任务的费用待核对，不再占用全部余额。已明确报价的任务可使用可用余额提交；费用未知的任务需先核账。待核对费用仍需补结算。` : ''
 const availableAmount = account ? Number(account.available ?? account.balance) : NaN
 // 画布不常驻余额，只在余额不足或有待核对账单时给出提醒。
 const alert: '' | 'empty' | 'review' = Number.isFinite(availableAmount) && availableAmount <= 0 ? 'empty' : reviewCount > 0 ? 'review' : ''
 return { syncError, setPanelEl, open, account, code, setCode, busy, message, reviewNotice, alert, show, close, load, redeem, onKeyDown }
}
export type WalletController = ReturnType<typeof useWallet>
export function displayMoney(value: string) {
 const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value)
 if (!match) return '—'
 const whole = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
 const fraction = (match[3] ?? '').replace(/0+$/, '').padEnd(2, '0')
 return `${match[1]}¥${whole}.${fraction}`
}
export const walletDate = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false })

export function walletChargeStatus(usage: Usage) {
 const refund = refundLabel(usage, displayMoney)
 if (refund) return refund
 if (usage.settled) return displayMoney(usage.actualCost || '0')
 if (usage.estimatedCost) return `待结算 · 预留 ${displayMoney(usage.estimatedCost)}`
 return usage.status === '待核对' ? '费用待核对' : '待报价 · 预留可用余额'
}

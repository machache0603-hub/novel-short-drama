import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { getWallet, redeemWallet, type Usage, type WalletAccount } from '../../../api/wallet'
import { refundLabel } from '../../../utils/billing'
export function useWallet() {
 const [open, setOpen] = useState(false)
 const [account, setAccount] = useState<WalletAccount | null>(null)
 const [code, setCode] = useState('')
 const [busy, setBusy] = useState(false)
 const [message, setMessage] = useState('')
 const [syncError, setSyncError] = useState(false)
 const pending = useRef(false)
 const generation = useRef(0)
 useEffect(() => {
  let active = true
  let fetching = false
  let controller: AbortController | null = null
  const refresh = async () => {
   if (!active || document.hidden || pending.current || fetching) return
   fetching = true
   controller = new AbortController()
   const version = generation.current
   const timeout = window.setTimeout(() => controller?.abort(), 10000)
   try {
    const data = await getWallet(controller.signal)
    if (active && version === generation.current) { setAccount(data); setSyncError(false) }
   } catch { if (active && version === generation.current) setSyncError(true) }
   finally { window.clearTimeout(timeout); fetching = false }
  }
  void refresh()
  const timer = window.setInterval(() => { void refresh() }, 4000)
  const resume = () => { void refresh() }
  window.addEventListener('focus', resume)
  window.addEventListener('online', resume)
  document.addEventListener('visibilitychange', resume)
  return () => {
   active = false; controller?.abort(); window.clearInterval(timer)
   window.removeEventListener('focus', resume)
   window.removeEventListener('online', resume)
   document.removeEventListener('visibilitychange', resume)
  }
 }, [])
 const load = async () => {
  if (pending.current) return
  const version = ++generation.current
  pending.current = true; setBusy(true); setMessage('')
  try { const data = await getWallet(); if (version === generation.current) { setAccount(data); setSyncError(false) } }
  catch (e) { if (version === generation.current) setMessage(e instanceof Error ? e.message : '加载失败') }
  finally { pending.current = false; if (version === generation.current) setBusy(false) }
 }
 const show = () => { setOpen(true); void load() }
 const close = () => { if (!pending.current) setOpen(false) }
 const redeem = async () => {
  if (pending.current || !code.trim()) return
  ++generation.current
  pending.current = true; setBusy(true); setMessage('')
  try { setAccount(await redeemWallet(code.trim())); setSyncError(false); setCode(''); setMessage('兑换成功，余额已更新') }
  catch (e) { setMessage(e instanceof Error ? e.message : '兑换失败') }
  finally { pending.current = false; setBusy(false) }
 }
 const setPanelEl = useCallback((el: HTMLElement | null) => { el?.querySelector<HTMLButtonElement>('button')?.focus() }, [])
 const onKeyDown = (e: KeyboardEvent) => {
  e.stopPropagation()
  if (e.key === 'Escape') { close(); return }
  if (e.key === 'Tab') {
   const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]'))
   const first = items[0], last = items.at(-1)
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

import { useCallback, useRef, useState, type KeyboardEvent } from 'react'
import { adjustWallet, createWalletCodes, disableWalletCode, getUserWallet, listWalletCodes, reconcileWallet, type RedeemCode, type Usage, type WalletAccount } from '../../../api/wallet'
export function useWalletAdmin() {
 const [target, setTarget] = useState<{ id: number; name: string } | null>(null)
 const [account, setAccount] = useState<WalletAccount | null>(null)
 const [codesOpen, setCodesOpen] = useState(false)
 const [codes, setCodes] = useState<RedeemCode[]>([])
 const [created, setCreated] = useState<RedeemCode[]>([])
 const [busy, setBusy] = useState(false)
 const [error, setError] = useState('')
 const [amount, setAmount] = useState('')
 const [reason, setReason] = useState('')
 const [count, setCount] = useState('1')
 const [expiry, setExpiry] = useState('')
 const [settlement, setSettlement] = useState('')
 const active = useRef(false)
 const lastRequest = useRef({ signature: '', id: '' })
 const requestID = (signature: string) => {
  if (lastRequest.current.signature !== signature) lastRequest.current = { signature, id: crypto.randomUUID() }
  return lastRequest.current.id
 }
 const run = async (fn: () => Promise<void>) => {
  if (active.current) return
  active.current = true; setBusy(true); setError('')
  try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '操作失败') }
  finally { active.current = false; setBusy(false) }
 }
 const reset = () => { setAmount(''); setReason(''); setSettlement(''); setError(''); lastRequest.current = { signature: '', id: '' } }
 const openUser = (id: number, name: string) => {
  if (active.current) return
  reset(); setTarget({ id, name }); setAccount(null)
  void run(async () => setAccount(await getUserWallet(id)))
 }
 const openCodes = () => { if (active.current) return; reset(); setCreated([]); setCodesOpen(true); void run(async () => setCodes(await listWalletCodes())) }
 const close = () => { if (!active.current) { setTarget(null); setCodesOpen(false) } }
 const submit = () => run(async () => {
  if (!target || !amount.trim() || !reason.trim()) return
  const id = requestID(JSON.stringify([target.id, amount, reason, settlement]))
  setAccount(settlement ? await reconcileWallet(target.id, settlement, amount, reason) : await adjustWallet(target.id, amount, reason, id))
  reset(); setError('余额已更新')
 })
 const create = () => run(async () => {
  const expiresAt = expiry ? new Date(expiry).toISOString() : ''
  const body = { amount, count: Number(count), label: reason.trim(), expiresAt, requestId: requestID(JSON.stringify([amount, count, reason, expiry])) }
  const result = await createWalletCodes(body); setCreated(result); setCodes(await listWalletCodes())
  if (result.every(c => !c.code)) setError('这批兑换码已创建。完整码仅首次显示，请使用已保存的文件；如未保存，请停用后重新创建。')
  else setError('已创建，请立即复制或下载。关闭后无法再次查看完整兑换码。')
 })
 const disable = (id: string) => run(async () => { await disableWalletCode(id); setCodes(await listWalletCodes()); setCreated(items => items.filter(c => c.id !== id)) })
 const startSettlement = (id: string) => { setSettlement(id); setAmount(''); setReason(''); setError('请根据服务商账单填写最终金额；确认未扣费填写 0。') }
 const cancelSettlement = () => reset()
 const download = () => {
  const blob = new Blob(['金额,兑换码,备注,有效期\n' + created.filter(c => c.code).map(c => [c.amount, c.code, c.label, c.expiresAt || '永久'].map(v => `"${String(v).replaceAll('"', '""')}"`).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = '余额兑换码.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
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
 return { setPanelEl, target, account, codesOpen, codes, created, busy, error, amount, setAmount, reason, setReason, count, setCount, expiry, setExpiry, settlement, openUser, openCodes, close, submit, create, disable, startSettlement, cancelSettlement, download, onKeyDown }
}
export const adminMoney = (n: string) => `¥${n.includes('.') ? n.replace(/0+$/, '').replace(/\.$/, '') : n}`
export function adminChargeStatus(usage: Usage) {
 if (usage.status === 'refunded') return `已退还 ${adminMoney(usage.refundedCost ?? '0')}`
 if (usage.status === 'not_billed') return '未扣费'
 if (usage.status === '退款待处理') return '退款待处理'
 return usage.settled ? `已结算 ${adminMoney(usage.actualCost || '0')}` : usage.status || '待核对'
}
export const codeState = (c: RedeemCode) => c.usedBy ? `已兑换 · 用户 ${c.usedBy}` : c.disabled ? '已停用' : c.expiresAt && Date.parse(c.expiresAt) <= Date.now() ? '已过期' : '未使用'

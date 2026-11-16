// 余额与兑换码主 hook：兑换码列表、创建（同一输入复用 requestId，防重复创建）、停用（二次确认）、
// 筛选、批次汇总与导出。创建 / 停用 / 下载逻辑与原用户管理弹窗一致。
import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../../../../api/http'
import { createWalletCodes, disableWalletCode, listWalletCodes, type RedeemCode } from '../../../../api/wallet'
import { usePermissions } from '../../../../hooks/usePermissions'
import { adminMoney } from '../../../../utils/money'
import { codesCSV, codeTotals, createdCSV, downloadText, filterCodes, summarizeBatches, type CodeFilters } from './codeView'

const PAGE_SIZE = 20

export function useWallet() {
  const { can } = usePermissions()
  const [codes, setCodes] = useState<RedeemCode[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [created, setCreated] = useState<RedeemCode[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [amount, setAmount] = useState('')
  const [count, setCount] = useState('1')
  const [label, setLabel] = useState('')
  const [expiry, setExpiry] = useState('')
  const [filters, setFilters] = useState<CodeFilters>({ query: '', status: '' })
  const [page, setPage] = useState(1)
  const [disableTarget, setDisableTarget] = useState<RedeemCode | null>(null)
  const active = useRef(false)
  const lastRequest = useRef({ signature: '', id: '' })

  useEffect(() => {
    let alive = true
    listWalletCodes()
      .then(list => { if (alive) setCodes(list) })
      .catch(reason => { if (alive) setLoadError(errorMessage(reason, '兑换码读取失败')) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  const requestID = (signature: string) => {
    if (lastRequest.current.signature !== signature) lastRequest.current = { signature, id: crypto.randomUUID() }
    return lastRequest.current.id
  }

  async function run(fn: () => Promise<void>) {
    if (active.current) return
    active.current = true; setBusy(true); setError(''); setMessage('')
    try { await fn() } catch (reason) { setError(errorMessage(reason, '操作失败')) }
    finally { active.current = false; setBusy(false) }
  }

  function reload() {
    void run(async () => {
      setLoading(true)
      try { setCodes(await listWalletCodes()); setLoadError('') }
      catch (reason) { setLoadError(errorMessage(reason, '兑换码读取失败')) }
      finally { setLoading(false) }
    })
  }

  function create() {
    void run(async () => {
      const expiresAt = expiry ? new Date(expiry).toISOString() : ''
      const body = { amount, count: Number(count), label: label.trim(), expiresAt, requestId: requestID(JSON.stringify([amount, count, label, expiry])) }
      const result = await createWalletCodes(body)
      setCreated(result)
      setCodes(await listWalletCodes())
      if (result.every(c => !c.code)) setMessage('这批兑换码已创建。完整码仅首次显示，请使用已保存的文件；如未保存，请停用后重新创建。')
      else setMessage('已创建，请立即复制或下载。离开此页面后无法再次查看完整兑换码。')
    })
  }

  function confirmDisable() {
    const target = disableTarget
    if (!target) return
    void run(async () => {
      await disableWalletCode(target.id)
      setCodes(await listWalletCodes())
      setCreated(items => items.filter(c => c.id !== target.id))
      setDisableTarget(null)
      setMessage(`尾号 ${target.last4} 的兑换码已停用。`)
    })
  }

  function changeFilter(key: keyof CodeFilters, value: string) {
    setFilters(current => ({ ...current, [key]: value }))
    setPage(1)
  }

  const filtered = filterCodes(codes, filters)
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)

  return {
    codes, loading, loadError, created, busy, error, message,
    amount, setAmount, count, setCount, label, setLabel, expiry, setExpiry,
    filters, changeFilter, filtered, rows: filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    page: currentPage, totalPages, setPage, pageSize: PAGE_SIZE,
    totals: codeTotals(codes),
    batches: summarizeBatches(codes).slice(0, 8),
    disableTarget,
    disableBody: disableTarget ? `停用后尾号 ${disableTarget.last4}（${adminMoney(disableTarget.amount)}）的兑换码将无法再兑换，此操作不可撤销。` : '',
    canCreate: can('wallet.codes.create'),
    canDisable: can('wallet.codes.disable'),
    reload, create,
    askDisable: (code: RedeemCode) => setDisableTarget(code),
    cancelDisable: () => { if (!active.current) setDisableTarget(null) },
    confirmDisable,
    filterBatch: (batchLabel: string) => { setFilters({ query: batchLabel, status: '' }); setPage(1) },
    clearFilters: () => { setFilters({ query: '', status: '' }); setPage(1) },
    download: () => downloadText(createdCSV(created), '余额兑换码.csv'),
    exportList: () => downloadText(codesCSV(filtered), '兑换码列表（尾号）.csv'),
  }
}

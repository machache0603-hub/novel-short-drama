import { useEffect, useRef, useState } from 'react'
import { listBillingSettlements, reviewBillingSettlement } from '../../../../api/billing'
import { errorMessage } from '../../../../api/http'
import type { BillingRecord } from '../../../../types/billing'
import { settlementFields } from '../../../../utils/billing'

export function useBillingSettlements() {
  const [list, setList] = useState<BillingRecord[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [selected, setSelected] = useState<BillingRecord | null>(null), [search, setSearch] = useState(''), [status, setStatus] = useState('review')
  const [action, setAction] = useState(''), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 })
  const applied = useRef({ status: 'review', q: '' })
  const generation = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    const controller = new AbortController()
    listBillingSettlements(1, 'review', '', controller.signal).then(data => { if (alive.current) { setList(data.list); setPagination({ page: data.page, pageSize: data.pageSize, total: data.total }) } }).catch(e => { if (alive.current && !controller.signal.aborted) setError(errorMessage(e)) }).finally(() => { if (alive.current) setLoading(false) })
    return () => { alive.current = false; controller.abort() }
  }, [])
  async function loadPage(page: number, filter = applied.current) {
    if (busy) return
    const current = ++generation.current
    setLoading(true); setError('')
    try { const data = await listBillingSettlements(page, filter.status, filter.q); if (alive.current && current === generation.current) { setList(data.list); setPagination({ page: data.page, pageSize: data.pageSize, total: data.total }); applied.current = filter } }
    catch (e) { if (alive.current && current === generation.current) setError(errorMessage(e)) }
    finally { if (alive.current && current === generation.current) setLoading(false) }
  }
  function refresh() { return loadPage(pagination.page) }
  function applyFilters() { return loadPage(1, { status, q: search.trim() }) }
  function changePage(page: number) { if (page > 0 && page <= Math.max(1, Math.ceil(pagination.total / pagination.pageSize))) void loadPage(page) }
  function choose(record: BillingRecord) { setSelected(record); setReason(''); setError(''); setMessage(''); setAction('') }
  function close() { if (!busy) { setSelected(null); setAction('') } }
  async function reloadSelected() {
    if (!selected || busy) return
    setBusy(true); setError('')
    try { const data = await listBillingSettlements(1, '', selected.id); const row = data.list.find(r => r.id === selected.id && r.userId === selected.userId); if (!row) throw new Error('未在当前结果中找到原账单，请关闭后重新查询'); if (alive.current) { setSelected(row); setAction(''); setMessage('已读取原账单最新状态并保留核对原因，请核对后再操作。') } }
    catch (e) { if (alive.current) setError(errorMessage(e)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function review() {
    if (!selected || busy || !selected.fingerprint || !reason.trim() || !action) return
    setBusy(true); setError('')
    try {
      const next = await reviewBillingSettlement(selected, action, reason.trim())
      if (alive.current) { setList(list => list.map(row => row.id === next.id && row.userId === next.userId ? next : row)); setSelected(next); setAction(''); setReason(''); setMessage('核对动作已处理，原用量、计价明细和流水保留。') }
    } catch (e) { if (alive.current) setError(`${errorMessage(e)}。核对原因已保留，请刷新原记录后重试；不要重新提交上游任务。`) }
    finally { if (alive.current) setBusy(false) }
  }
  return { rows: list, pagination, changePage, applyFilters, loading, error, selected, search, setSearch, status, setStatus, action, setAction, reason, setReason, busy, message, refresh, choose, close, review, reloadSelected, fields: selected ? settlementFields(selected.settlement) : [] }
}

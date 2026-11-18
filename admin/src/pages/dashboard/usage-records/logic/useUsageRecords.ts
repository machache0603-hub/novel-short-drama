import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { filtersFromQuery, usageCategory, usagePeriod, usageSummaryKey } from './filters'
import { fetchUsageDetail, fetchUsageRecords, fetchUsageSummary, reviewImageDelivery, type UsageFilters, type UsagePage, type UsageRecord, type UsageSummary } from '../../../../api/usageRecords'

const emptyFilters: UsageFilters = { query: '', userId: '', kind: '', status: '', from: '', to: '' }

export function useUsageRecords(query = '') {
  const [initialFilters] = useState(() => {
    const initial = filtersFromQuery(query)
    const category = usageCategory(initial)
    return { ...initial, category: category === 'all' ? '' : category }
  })
  const [filters, setFilters] = useState<UsageFilters>(initialFilters)
  const [data, setData] = useState<UsagePage | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [summaryError, setSummaryError] = useState('')
  const [automatic, setAutomatic] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<UsageRecord | null>(null)
  const [detailBusy, setDetailBusy] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [copied, setCopied] = useState('')
  const [updated, setUpdated] = useState('')
  const [checkedAt, setCheckedAt] = useState(0)
  const applied = useRef<{ filters: UsageFilters; page: number }>({ filters: initialFilters, page: 1 })
  const listController = useRef<AbortController | null>(null)
  const summaryController = useRef<AbortController | null>(null)
  const detailController = useRef<AbortController | null>(null)
  const detailID = useRef<string | null>(null)
  const automaticRef = useRef(true)
  const listPending = useRef(false)
  const detailPending = useRef(false)
	const actionPending = useRef(false)
	const [actionBusy, setActionBusy] = useState(false)
	const [refundConfirm, setRefundConfirm] = useState(false)

  const load = useCallback(async (next: UsageFilters, page: number) => {
    listController.current?.abort()
    const controller = new AbortController()
    listController.current = controller
    applied.current = { filters: next, page }
    listPending.current = true
    setBusy(true)
    setError('')
    const timer = window.setTimeout(() => controller.abort('timeout'), 20000)
    try {
      const result = await fetchUsageRecords(next, page, controller.signal)
      if (controller.signal.aborted) return
      setData(result)
      setCheckedAt(Date.now())
      setUpdated(new Date().toLocaleTimeString('zh-CN', { hour12: false }))
    } catch (err) {
      if (listController.current === controller && (!controller.signal.aborted || controller.signal.reason === 'timeout')) setError(controller.signal.reason === 'timeout' ? '读取超时，请重试' : err instanceof Error ? err.message : '读取使用记录失败')
    } finally {
      window.clearTimeout(timer)
      if (listController.current === controller) { listPending.current = false; setBusy(false) }
    }
  }, [])

  const loadSummary = useCallback(async (next: UsageFilters) => {
    summaryController.current?.abort()
    const controller = new AbortController()
    summaryController.current = controller
    setSummaryError('')
    const timer = window.setTimeout(() => controller.abort('timeout'), 20000)
    try {
      const result = await fetchUsageSummary(next, controller.signal)
      if (!result?.day || !result.month || !Array.isArray(result.models)) throw new Error('服务器未返回用量汇总')
      if (!controller.signal.aborted) setSummary(result)
    } catch (err) {
      if (summaryController.current === controller && (!controller.signal.aborted || controller.signal.reason === 'timeout')) {
        setSummaryError(controller.signal.reason === 'timeout' ? '汇总读取超时' : err instanceof Error ? err.message : '汇总读取失败')
      }
    } finally {
      window.clearTimeout(timer)
      if (summaryController.current === controller) summaryController.current = null
    }
  }, [])

  const loadDetail = useCallback(async (id: string) => {
    detailController.current?.abort()
    const controller = new AbortController()
    detailController.current = controller
    detailPending.current = true
    setDetailBusy(true)
    setDetailError('')
    const timer = window.setTimeout(() => controller.abort('timeout'), 20000)
    try {
      const result = await fetchUsageDetail(id, controller.signal)
      if (!controller.signal.aborted && detailID.current === id) { setDetail(result); setCheckedAt(Date.now()) }
    } catch (err) {
      if ((!controller.signal.aborted || controller.signal.reason === 'timeout') && detailID.current === id) setDetailError(controller.signal.reason === 'timeout' ? '详情读取超时，请重试' : err instanceof Error ? err.message : '详情读取失败')
    } finally {
      window.clearTimeout(timer)
      if (detailController.current === controller) { detailPending.current = false; setDetailBusy(false) }
    }
  }, [])

  useEffect(() => {
    let alive = true
    void Promise.resolve().then(() => {
      if (!alive) return
      void load(applied.current.filters, 1)
      void loadSummary(applied.current.filters)
    })
    const interval = window.setInterval(() => {
      if (!automaticRef.current || document.hidden || listPending.current) return
      void load(applied.current.filters, applied.current.page)
      if (detailID.current && !detailPending.current) void loadDetail(detailID.current)
    }, 10000)
    const summaryInterval = window.setInterval(() => {
      if (automaticRef.current && !document.hidden && !summaryController.current) void loadSummary(applied.current.filters)
    }, 60000)
    return () => {
      alive = false
      window.clearInterval(interval)
      window.clearInterval(summaryInterval)
      listController.current?.abort()
      summaryController.current?.abort()
      detailController.current?.abort()
      listController.current = null
      summaryController.current = null
      detailController.current = null
    }
  }, [load, loadDetail, loadSummary])

  function changeFilter(key: keyof UsageFilters, value: string) { setFilters(current => ({ ...current, [key]: value })) }
  function applyFilters(next: UsageFilters) {
    const custom = usagePeriod(next) === 'custom'
    if (custom && next.from && next.to && next.from > next.to) { setError('开始日期不能晚于结束日期'); return }
    if (usageSummaryKey(next) !== usageSummaryKey(applied.current.filters)) {
      setSummary(null)
      void loadSummary(next)
    }
    setFilters(next)
    setData(null)
    void load(next, 1)
  }
  function search(event: FormEvent) {
    event.preventDefault()
    applyFilters(filters)
  }
  function selectCategory(category: string) {
    if (category === usageCategory(filters)) return
    applyFilters({ ...applied.current.filters, category: category === 'all' ? '' : category, kind: '', model: '', channel: '' })
  }
  function selectPeriod(period: string) {
    if (period === 'custom') {
      setFilters(current => ({ ...current, period }))
      return
    }
    applyFilters({ ...filters, period, from: '', to: '' })
  }
  function reset() { applyFilters({ ...emptyFilters, category: filters.category }) }
  function refreshSummary() { void loadSummary(applied.current.filters) }
  function refresh() { void load(applied.current.filters, applied.current.page); refreshSummary() }
  function goPage(page: number) { void load(applied.current.filters, page) }
  function toggleAutomatic() { automaticRef.current = !automaticRef.current; setAutomatic(automaticRef.current) }
  function openDetail(id: string) { detailID.current = id; setSelected(id); setDetail(null); setCopied(''); setRefundConfirm(false); void loadDetail(id) }
  function closeDetail() { detailID.current = null; detailController.current?.abort(); setSelected(null); setDetail(null) }
  function refreshDetail() { if (detailID.current) void loadDetail(detailID.current) }
  function setDialogEl(el: HTMLDialogElement | null) { if (el && !el.open) el.showModal() }
  async function copyID() {
    if (!detailID.current) return
    try { await navigator.clipboard.writeText(detailID.current); setCopied('已复制') } catch { setCopied('复制失败，请手动选择编号') }
  }
	async function deliveryAction(action: 'retry' | 'refund') {
		const id = detailID.current
		if (!id || actionPending.current) return
		if (action === 'refund' && !refundConfirm) { setRefundConfirm(true); return }
		actionPending.current = true; setActionBusy(true); setDetailError('')
		try {
			await reviewImageDelivery(id, action)
			setRefundConfirm(false)
			if (detailID.current === id) await loadDetail(id)
			await load(applied.current.filters, applied.current.page)
			refreshSummary()
		} catch (err) {
			if (detailID.current === id) setDetailError(err instanceof Error ? err.message : '操作失败，请刷新核对原记录')
		} finally { actionPending.current = false; setActionBusy(false) }
	}
	function retryDelivery() { void deliveryAction('retry') }
	function refundDelivery() { void deliveryAction('refund') }
	function cancelRefund() { setRefundConfirm(false) }
  const filtered = !!(filters.query || filters.userId || filters.kind || filters.status || filters.model || filters.channel || usagePeriod(filters))
  return { filtered, filters, data, busy, error, summary, summaryError, automatic, updated, checkedAt, selected, detail, detailBusy, detailError, copied,
    category: usageCategory(filters), period: usagePeriod(filters), selectCategory, selectPeriod, refreshSummary,
		actionBusy, refundConfirm, retryDelivery, refundDelivery, cancelRefund,
    totalPages: Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20))),
    changeFilter, search, reset, refresh, goPage, toggleAutomatic, openDetail, closeDetail, refreshDetail, setDialogEl, copyID }
}

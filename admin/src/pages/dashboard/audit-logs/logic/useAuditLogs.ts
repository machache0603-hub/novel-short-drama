// 操作审计主 hook（契约接口，后端未实现时显示「后端未接入」）。
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { auditExportURL, fetchAuditLog, fetchAuditLogs, type AuditFilters, type AuditLog, type AuditPage } from '../../../../api/auditLogs'
import { errorMessage, isNotIntegrated } from '../../../../api/http'
import { usePermissions } from '../../../../hooks/usePermissions'

const emptyFilters: AuditFilters = { query: '', adminId: '', category: '', result: '', from: '', to: '' }

export function useAuditLogs() {
  const { can } = usePermissions()
  const [filters, setFilters] = useState<AuditFilters>(emptyFilters)
  const [applied, setApplied] = useState<AuditFilters>(emptyFilters)
  const [data, setData] = useState<AuditPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notIntegrated, setNotIntegrated] = useState(false)
  const [selected, setSelected] = useState<AuditLog | null>(null)
  const [detail, setDetail] = useState<AuditLog | null>(null)
  const [detailError, setDetailError] = useState('')
  const list = useRef<AbortController | null>(null)
  const detailRequest = useRef<AbortController | null>(null)

  function handle(reason: unknown, controller: AbortController) {
    if (controller.signal.aborted) return
    if (isNotIntegrated(reason)) setNotIntegrated(true)
    else setError(errorMessage(reason, '审计日志读取失败'))
  }

  async function load(next: AuditFilters, page: number) {
    list.current?.abort()
    const controller = new AbortController()
    list.current = controller
    setLoading(true); setError('')
    try {
      const value = await fetchAuditLogs(next, page, controller.signal)
      if (controller.signal.aborted) return
      setData(value); setApplied(next); setNotIntegrated(false)
    } catch (reason) { handle(reason, controller) }
    finally { if (list.current === controller) { list.current = null; setLoading(false) } }
  }

  useEffect(() => {
    const controller = new AbortController()
    list.current = controller
    fetchAuditLogs(emptyFilters, 1, controller.signal)
      .then(value => { if (!controller.signal.aborted) setData(value) })
      .catch(reason => {
        if (controller.signal.aborted) return
        if (isNotIntegrated(reason)) setNotIntegrated(true)
        else setError(errorMessage(reason, '审计日志读取失败'))
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    const detailPending = detailRequest
    return () => { controller.abort(); detailPending.current?.abort() }
  }, [])

  function search(event: FormEvent) {
    event.preventDefault()
    if (filters.from && filters.to && filters.from > filters.to) { setError('开始日期不能晚于结束日期'); return }
    void load(filters, 1)
  }

  function openDetail(log: AuditLog) {
    detailRequest.current?.abort()
    const controller = new AbortController()
    detailRequest.current = controller
    setSelected(log); setDetail(null); setDetailError('')
    fetchAuditLog(log.id, controller.signal)
      .then(value => { if (!controller.signal.aborted) setDetail(value) })
      .catch(reason => { if (!controller.signal.aborted) setDetailError(errorMessage(reason, '详情读取失败')) })
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)))
  return {
    filters, data, loading, error, notIntegrated, selected, detail, detailError, totalPages,
    filtered: Object.values(applied).some(Boolean),
    exportHref: auditExportURL(applied),
    canExport: can('audit.export') && !notIntegrated && !!data?.total,
    changeFilter: (key: keyof AuditFilters, value: string) => setFilters(current => ({ ...current, [key]: value })),
    search,
    reset: () => { setFilters(emptyFilters); void load(emptyFilters, 1) },
    reload: () => void load(applied, data?.page ?? 1),
    goPage: (page: number) => void load(applied, page),
    openDetail,
    closeDetail: () => { detailRequest.current?.abort(); setSelected(null) },
  }
}

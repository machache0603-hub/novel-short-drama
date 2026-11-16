// 收入与消费主 hook（契约接口，后端未实现时显示「后端未接入」）。
import { useEffect, useRef, useState } from 'react'
import { fetchFinanceSummary, financeExportURL, type FinanceDays, type FinanceSummary } from '../../../../api/finance'
import { errorMessage, isNotIntegrated } from '../../../../api/http'
import { usePermissions } from '../../../../hooks/usePermissions'
import { financeKpis } from './financeView'

export const financeRanges: { days: FinanceDays; label: string }[] = [
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
]

export function useFinance() {
  const { can } = usePermissions()
  const [days, setDays] = useState<FinanceDays>(30)
  const [data, setData] = useState<FinanceSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notIntegrated, setNotIntegrated] = useState(false)
  const pending = useRef<AbortController | null>(null)

  async function load(range: FinanceDays) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError('')
    try {
      const value = await fetchFinanceSummary(range, controller.signal)
      if (controller.signal.aborted) return
      setData(value)
      setNotIntegrated(false)
    } catch (reason) {
      if (controller.signal.aborted) return
      if (isNotIntegrated(reason)) setNotIntegrated(true)
      else setError(errorMessage(reason, '收支统计读取失败'))
    } finally {
      if (pending.current === controller) { pending.current = null; setLoading(false) }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    pending.current = controller
    fetchFinanceSummary(30, controller.signal)
      .then(value => { if (!controller.signal.aborted) setData(value) })
      .catch(reason => {
        if (controller.signal.aborted) return
        if (isNotIntegrated(reason)) setNotIntegrated(true)
        else setError(errorMessage(reason, '收支统计读取失败'))
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [])

  return {
    days, data, loading, error, notIntegrated,
    kpis: data ? financeKpis(data) : [],
    exportHref: financeExportURL(days),
    canExport: can('finance.export') && !notIntegrated && !!data,
    selectRange: (next: FinanceDays) => { if (next !== days) { setDays(next); void load(next) } },
    reload: () => void load(days),
  }
}

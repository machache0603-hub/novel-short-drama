import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchBrowserPool } from '../../../../api/browserPool'
import type { PoolAccount } from '../../../../api/browserPool'
import { useCookiePool } from './useCookiePool'
import { useHostedPool } from './useHostedPool'
import { useAccountDeletion } from './useAccountDeletion'
import { useAccountList } from './useAccountList'

export function useDoubaoAccounts() {
  const [accounts, setAccounts] = useState<PoolAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [statisticsNote, setStatisticsNote] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const alive = useRef(true)
  const tableEl = useRef<HTMLDivElement | null>(null)
  const refresh = useCallback(() => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    return fetchBrowserPool(controller.signal).then(data => {
      if (!alive.current || controller.signal.aborted) return
      setAccounts(data.accounts.filter(account => account.hosted))
      setStatisticsNote(data.statisticsError || (data.unattributedSuccesses ? `另有 ${data.unattributedSuccesses} 条旧成功记录缺少账号标识，未计入各账号统计。` : ''))
      setError('')
    }).catch(e => {
      if (alive.current && !controller.signal.aborted) setError(e instanceof Error ? e.message : '账号读取失败，请重试')
    }).finally(() => {
      if (pending.current === controller) {
        pending.current = null
        if (alive.current) { setLoading(false); setRefreshing(false) }
      }
    })
  }, [])
  useEffect(() => {
    alive.current = true
    void refresh()
    const timer = window.setInterval(() => { if (!document.hidden && !pending.current) void refresh() }, 10000)
    return () => { alive.current = false; pending.current?.abort(); window.clearInterval(timer) }
  }, [refresh])
  const host = useHostedPool(refresh)
  const { setEditorEl, ...cookies } = useCookiePool(refresh)
  const { setDialogEl, ...deletion } = useAccountDeletion(() => { cookies.cancel(); void refresh() })
  const list = useAccountList(accounts, () => tableEl.current?.scrollTo({ top: 0, left: 0 }))
  const setTableEl = useCallback((el: HTMLDivElement | null) => { tableEl.current = el }, [])
  const reload = () => { setRefreshing(true); void refresh() }
  return {
    accounts, list, loading, refreshing, error, reload, host, cookies, setEditorEl, setTableEl, deletion, setDialogEl, statisticsNote,
    showHelp, toggleHelp: () => setShowHelp(previous => !previous),
    validCount: accounts.filter(account => !account.removalPending && account.hostSession?.status === 'valid').length,
    enabledCount: accounts.filter(account => account.enabled).length,
  }
}

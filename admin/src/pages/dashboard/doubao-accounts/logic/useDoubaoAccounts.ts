import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchBrowserPool } from '../../../../api/browserPool'
import type { BrowserPool } from '../../../../api/browserPool'
import { useCookiePool } from './useCookiePool'
import { useHostedPool } from './useHostedPool'
import { useAccountDeletion } from './useAccountDeletion'
import { useAccountList } from './useAccountList'
import { usePoolConfiguration } from './usePoolConfiguration'
import { withPreviousStatistics } from './poolConfiguration'

export function useDoubaoAccounts() {
  const [data, setData] = useState<BrowserPool | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const alive = useRef(true)
  const tableEl = useRef<HTMLDivElement | null>(null)
  const revision = useRef(-1)
  const receive = useCallback((value: BrowserPool, configurationOnly = false) => {
    if (!alive.current || value.revision < revision.current) return
    revision.current = value.revision
    setData(previous => configurationOnly ? withPreviousStatistics(previous, value) : value); setError('')
  }, [])
  const refresh = useCallback(() => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    return fetchBrowserPool(controller.signal).then(data => {
      if (!alive.current || controller.signal.aborted) return
      receive(data)
    }).catch(e => {
      if (alive.current && !controller.signal.aborted) setError(e instanceof Error ? e.message : '账号读取失败，请重试')
    }).finally(() => {
      if (pending.current === controller) {
        pending.current = null
        if (alive.current) { setLoading(false); setRefreshing(false) }
      }
    })
  }, [receive])
  const applyConfiguration = useCallback((value: BrowserPool, configurationOnly: boolean) => {
    // 写接口不含历史统计：先保留同一天的已读统计，再异步补齐，不能把缺省误显示为 0。
    // 取消旧读取，避免迟到响应还原刚保存的启停或配置。
    pending.current?.abort(); pending.current = null
    receive(value, configurationOnly); setLoading(false); setRefreshing(false)
    if (configurationOnly) void refresh()
  }, [receive, refresh])
  useEffect(() => {
    alive.current = true
    void refresh()
    const timer = window.setInterval(() => { if (!document.hidden && !pending.current) void refresh() }, 10000)
    return () => { alive.current = false; pending.current?.abort(); window.clearInterval(timer) }
  }, [refresh])
  const host = useHostedPool(refresh)
  const { setDialogEl: setConfigurationDialogEl, ...configuration } = usePoolConfiguration(data, applyConfiguration)
  const { setEditorEl, ...cookies } = useCookiePool(refresh)
  const { setDialogEl, ...deletion } = useAccountDeletion(() => { cookies.cancel(); void refresh() })
  const accounts = useMemo(() => data?.accounts.filter(account => account.hosted) ?? [], [data])
  const statisticsNote = data?.statisticsError || (data?.unattributedSuccesses ? `另有 ${data.unattributedSuccesses} 条旧成功记录缺少账号标识，未计入各账号统计。` : '')
  const list = useAccountList(accounts, () => tableEl.current?.scrollTo({ top: 0, left: 0 }))
  const setTableEl = useCallback((el: HTMLDivElement | null) => { tableEl.current = el }, [])
  const reload = () => { setRefreshing(true); void refresh() }
  return {
    accounts, list, loading, refreshing, error, reload, host, cookies, setEditorEl, setTableEl, deletion, setDialogEl, statisticsNote, configuration, setConfigurationDialogEl, poolEnabled: data?.enabled ?? false,
    showHelp, toggleHelp: () => setShowHelp(previous => !previous),
    validCount: accounts.filter(account => !account.removalPending && account.hostSession?.status === 'valid').length,
    enabledCount: accounts.filter(account => account.enabled).length,
  }
}

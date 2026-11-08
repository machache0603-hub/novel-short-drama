import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchBrowserPool } from '../../../../api/browserPool'
import type { PoolAccount } from '../../../../api/browserPool'
import { checkedLabel, sessionLabel } from '../../../../utils/browserSession'
import { useCookiePool } from './useCookiePool'
import { useHostedPool } from './useHostedPool'

export function useCookieManagement() {
  const [accounts, setAccounts] = useState<PoolAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const alive = useRef(true)
  const refresh = useCallback(() => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    return fetchBrowserPool(controller.signal).then(data => {
      if (!alive.current || controller.signal.aborted) return
      setAccounts(data.accounts.filter(account => account.hosted))
      setError('')
    }).catch(e => {
      if (alive.current && !controller.signal.aborted) setError(e instanceof Error ? e.message : '账号读取失败，请重试')
    }).finally(() => {
      if (pending.current === controller) {
        pending.current = null
        if (alive.current) setLoading(false)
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
  return {
    accounts: accounts.map(account => ({ ...account, sessionLabel: sessionLabel(account.hostSession), checkedLabel: checkedLabel(account.hostSession) })),
    loading, error, refresh, host, cookies, setEditorEl,
    validCount: accounts.filter(account => account.hostSession?.status === 'valid').length,
  }
}

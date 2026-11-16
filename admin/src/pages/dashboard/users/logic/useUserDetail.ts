// 用户详情抽屉：资料、余额与最近流水、近期使用记录一页看全。只调用现有只读接口。
import { useRef, useState } from 'react'
import type { AdminUser } from '../../../../api/admin'
import { errorMessage } from '../../../../api/http'
import { fetchUsageRecords, type UsageRecord } from '../../../../api/usageRecords'
import { getUserWallet, type WalletAccount } from '../../../../api/wallet'

const RECENT = 5

export interface DetailAccess { wallet: boolean; usage: boolean }

export function useUserDetail() {
  const [user, setUser] = useState<AdminUser | null>(null)
  const [wallet, setWallet] = useState<WalletAccount | null>(null)
  const [walletError, setWalletError] = useState('')
  const [records, setRecords] = useState<UsageRecord[] | null>(null)
  const [recordTotal, setRecordTotal] = useState(0)
  const [recordError, setRecordError] = useState('')
  const version = useRef(0)
  const controller = useRef<AbortController | null>(null)

  function open(target: AdminUser, access: DetailAccess) {
    const current = ++version.current
    controller.current?.abort()
    const next = new AbortController()
    controller.current = next
    setUser(target)
    setWallet(null); setWalletError('')
    setRecords(null); setRecordTotal(0); setRecordError('')
    if (access.wallet) {
      getUserWallet(target.id)
        .then(value => { if (version.current === current) setWallet(value) })
        .catch(reason => { if (version.current === current) setWalletError(errorMessage(reason, '余额读取失败')) })
    }
    if (access.usage) {
      fetchUsageRecords({ query: '', userId: String(target.id), kind: '', status: '', from: '', to: '' }, 1, next.signal, RECENT)
        .then(page => { if (version.current === current) { setRecords(page.list); setRecordTotal(page.total) } })
        .catch(reason => { if (version.current === current && !next.signal.aborted) setRecordError(errorMessage(reason, '使用记录读取失败')) })
    }
  }

  function close() {
    version.current += 1
    controller.current?.abort()
    setUser(null)
  }

  return {
    user, wallet, walletError, records, recordTotal, recordError, open, close,
    entries: wallet?.entries.slice(0, RECENT) ?? [],
    pendingCharges: wallet?.charges.filter(charge => !charge.usage.settled && charge.usage.status === '待核对').length ?? 0,
    recordsHref: user ? `#/usage-records?userId=${user.id}` : '#/usage-records',
  }
}

export type UserDetailController = ReturnType<typeof useUserDetail>

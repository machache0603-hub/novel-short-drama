import { useCallback, useEffect, useRef, useState } from 'react'
import { removePoolAccount } from '../../../../api/browserPool'
import type { PoolAccount } from '../../../../api/browserPool'

export function useAccountDeletion(onChanged: () => void) {
  const [target, setTarget] = useState<PoolAccount | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const alive = useRef(true), pending = useRef(false)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const begin = (account: PoolAccount) => { if (!pending.current) { setTarget(account); setError(''); setMessage('') } }
  const cancel = () => { if (!pending.current) { setTarget(null); setError('') } }
  const onCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); cancel() }
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  async function confirm() {
    if (!target || pending.current) return
    pending.current = true; setBusy(true); setError('')
    try {
      const result = await removePoolAccount(target.id)
      if (!alive.current) return
      const remaining = result.accounts.find(account => account.id === target.id)
      setMessage(remaining?.removalPending ? '账号已停用并撤销连接，正在清理服务器 Cookie 和浏览器资料；服务恢复后会自动继续，也可点击“重试删除”。' : `已删除账号“${target.name}”及其服务器登录资料；历史视频和使用记录已保留。`)
      setTarget(null); onChanged()
    } catch (reason) {
      if (alive.current) { setError(reason instanceof Error ? reason.message : '删除暂未完成，请重试'); onChanged() }
    } finally { pending.current = false; if (alive.current) setBusy(false) }
  }
  return { target, busy, error, message, begin, cancel, confirm, onCancel, setDialogEl }
}

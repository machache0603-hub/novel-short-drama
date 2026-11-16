// 单个用户的余额抽屉：充值 / 调整、待核对扣费结算、生成消费与余额流水。
// 兑换码的创建与停用已移到「余额与兑换码」页面（wallet/logic/useRedeemCodes.ts），行为不变。
import { useRef, useState } from 'react'
import { adjustWallet, getUserWallet, reconcileWallet, type WalletAccount } from '../../../../api/wallet'
export { adminChargeStatus, adminMoney } from '../../../../utils/money'

export function useWalletAdmin() {
  const [target, setTarget] = useState<{ id: number; name: string } | null>(null)
  const [account, setAccount] = useState<WalletAccount | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [settlement, setSettlement] = useState('')
  const active = useRef(false)
  const lastRequest = useRef({ signature: '', id: '' })
  const requestID = (signature: string) => {
    if (lastRequest.current.signature !== signature) lastRequest.current = { signature, id: crypto.randomUUID() }
    return lastRequest.current.id
  }
  const run = async (fn: () => Promise<void>) => {
    if (active.current) return
    active.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '操作失败') }
    finally { active.current = false; setBusy(false) }
  }
  const reset = () => { setAmount(''); setReason(''); setSettlement(''); setError(''); lastRequest.current = { signature: '', id: '' } }
  const openUser = (id: number, name: string) => {
    if (active.current) return
    reset(); setTarget({ id, name }); setAccount(null)
    void run(async () => setAccount(await getUserWallet(id)))
  }
  const close = () => { if (!active.current) setTarget(null) }
  const submit = () => run(async () => {
    if (!target || !amount.trim() || !reason.trim()) return
    const id = requestID(JSON.stringify([target.id, amount, reason, settlement]))
    setAccount(settlement ? await reconcileWallet(target.id, settlement, amount, reason) : await adjustWallet(target.id, amount, reason, id))
    reset(); setError('余额已更新')
  })
  const startSettlement = (id: string) => { setSettlement(id); setAmount(''); setReason(''); setError('请根据服务商账单填写最终金额；确认未扣费填写 0。') }
  const cancelSettlement = () => reset()
  return { target, account, busy, error, amount, setAmount, reason, setReason, settlement, openUser, close, submit, startSettlement, cancelSettlement }
}

export type WalletAdminController = ReturnType<typeof useWalletAdmin>

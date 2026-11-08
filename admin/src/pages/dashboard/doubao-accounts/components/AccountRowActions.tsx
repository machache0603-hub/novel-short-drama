import type { AccountRow } from '../logic/accountList'
import type { useCookiePool } from '../logic/useCookiePool'
import type { useHostedPool } from '../logic/useHostedPool'
import { useAccountMenu } from '../logic/useAccountMenu'
import styles from '../styles/doubaoAccounts.module.css'

type Props = { account: AccountRow; host: ReturnType<typeof useHostedPool>; cookies: Omit<ReturnType<typeof useCookiePool>, 'setEditorEl'> }
export default function AccountRowActions({ account, host, cookies }: Props) {
  const { id, open, onToggle, setButtonEl, setMenuEl } = useAccountMenu()
  return <div className={styles.rowActions}>
    <button disabled={cookies.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => cookies.edit(account)}>编辑 Cookie</button>
    <button disabled={cookies.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => cookies.check([account])}>检查状态</button>
    <button ref={setButtonEl} popoverTarget={id} aria-expanded={open} aria-label={`更多操作：${account.name}`} disabled={host.busy || !host.status?.ready}>更多<svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m4 6 4 4 4-4" /></svg></button>
    <div ref={setMenuEl} id={id} popover="auto" onToggle={onToggle} className={styles.rowMenu} aria-label={`${account.name}的更多操作`}>
      <button disabled={host.busy || !host.status?.ready || !account.hostProvisioned} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.open(account.id, account.name)}>登录 / 检查账号</button>
      {!account.hostProvisioned && <button disabled={host.busy || !host.status?.ready} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.action(account.id, 'initialize')}>重新初始化</button>}
      <button disabled={host.busy || !host.status?.ready} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.action(account.id, 'stop')}>停止云端浏览器</button>
    </div>
  </div>
}

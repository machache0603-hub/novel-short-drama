import type { useAccountDeletion } from '../logic/useAccountDeletion'
import type { AccountRow } from '../logic/accountList'
import type { useCookiePool } from '../logic/useCookiePool'
import type { useHostedPool } from '../logic/useHostedPool'
import { useAccountMenu } from '../logic/useAccountMenu'
import styles from '../styles/doubaoAccounts.module.css'

type Props = { account: AccountRow; host: ReturnType<typeof useHostedPool>; cookies: Omit<ReturnType<typeof useCookiePool>, 'setEditorEl'>; deletion: Omit<ReturnType<typeof useAccountDeletion>, 'setDialogEl'> }
export default function AccountRowActions({ account, host, cookies, deletion }: Props) {
  const { id, open, onToggle, setButtonEl, setMenuEl } = useAccountMenu()
  return <div className={styles.rowActions}>
    <button disabled={account.removalPending || deletion.busy || cookies.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => cookies.edit(account)}>编辑 Cookie</button>
    <button disabled={account.removalPending || deletion.busy || cookies.busy || !host.status?.ready || !account.hostProvisioned} onClick={() => cookies.check([account])}>检查状态</button>
    <button ref={setButtonEl} popoverTarget={id} aria-expanded={open} aria-label={`更多操作：${account.name}`} disabled={account.removalPending || deletion.busy || host.busy || !host.status?.ready}>更多<svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="m3 5 5 6 5-6Z" /></svg></button>
    <button className={styles.deleteAction} title={account.deleteBlockedReason || '删除账号及服务器登录资料，保留历史视频和使用记录'} disabled={deletion.busy || host.busy || cookies.busy || Boolean(cookies.editor) || Boolean(account.deleteBlockedReason)} onClick={() => deletion.begin(account)}>{account.removalPending ? '重试删除' : '删除'}</button>
    <div ref={setMenuEl} id={id} popover="auto" onToggle={onToggle} className={styles.rowMenu} aria-label={`${account.name}的更多操作`}>
      <button disabled={account.removalPending || deletion.busy || host.busy || !host.status?.ready || !account.hostProvisioned} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.open(account.id, account.name)}>登录 / 检查账号</button>
      {!account.hostProvisioned && <button disabled={account.removalPending || deletion.busy || host.busy || !host.status?.ready} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.action(account.id, 'initialize')}>重新初始化</button>}
      <button disabled={account.removalPending || deletion.busy || host.busy || !host.status?.ready} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.action(account.id, 'stop')}>停止云端浏览器</button>
    </div>
  </div>
}

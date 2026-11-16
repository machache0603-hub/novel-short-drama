import type { useAccountDeletion } from '../logic/useAccountDeletion'
import type { AccountRow } from '../logic/accountList'
import type { useCookiePool } from '../logic/useCookiePool'
import type { useHostedPool } from '../logic/useHostedPool'
import { useAccountMenu } from '../logic/useAccountMenu'
import { usePermissions } from '../../../../hooks/usePermissions'
import type { PoolConfigurationUI } from '../logic/usePoolConfiguration'
import styles from '../styles/doubaoAccounts.module.css'

type Props = { account: AccountRow; host: ReturnType<typeof useHostedPool>; cookies: Omit<ReturnType<typeof useCookiePool>, 'setEditorEl'>; deletion: Omit<ReturnType<typeof useAccountDeletion>, 'setDialogEl'>; configuration: PoolConfigurationUI }
export default function AccountRowActions({ account, host, cookies, deletion, configuration }: Props) {
  const { id, open, onToggle, setButtonEl, setMenuEl } = useAccountMenu()
  const busy = configuration.busy || deletion.busy || host.busy || cookies.busy
  const { can } = usePermissions()
  return <div className={styles.rowActions}>
    <button disabled={account.removalPending || busy || !can('doubao.accounts')} onClick={() => configuration.openAccount(account)}>设置账号</button>
    <button disabled={account.removalPending || busy || !host.status?.ready || !account.hostProvisioned || !can('doubao.import')} onClick={() => cookies.edit(account)}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10.5 2.5l3 3L6 13H3v-3z" /></svg>编辑 Cookie</button>
    <button disabled={account.removalPending || busy || !host.status?.ready || !account.hostProvisioned || !can('doubao.check')} onClick={() => cookies.check([account])}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13.5 6.5A5.5 5.5 0 1 0 13.8 10M13.5 2.5v4h-4" /></svg>检查状态</button>
    <button ref={setButtonEl} popoverTarget={id} aria-expanded={open} aria-label={`更多操作：${account.name}`} disabled={account.removalPending || busy || !host.status?.ready}>更多<svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="m3 5 5 6 5-6Z" /></svg></button>
    <button className={styles.deleteAction} title={account.deleteBlockedReason || '删除账号及服务器登录资料，保留历史视频和使用记录'} disabled={busy || Boolean(cookies.editor) || Boolean(account.deleteBlockedReason) || !can('doubao.delete')} onClick={() => deletion.begin(account)}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 9h6.6l.7-9" /></svg>{account.removalPending ? '重试删除' : '删除'}</button>
    <div ref={setMenuEl} id={id} popover="auto" onToggle={onToggle} className={styles.rowMenu} aria-label={`${account.name}的更多操作`}>
      {account.blockedReason && <button disabled={account.removalPending || busy || !can('doubao.accounts')} popoverTarget={id} popoverTargetAction="hide" onClick={() => configuration.resume(account)}>恢复调度</button>}
      <button disabled={account.removalPending || busy || !host.status?.ready || !account.hostProvisioned} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.open(account.id, account.name)}>登录 / 检查账号</button>
      {!account.hostProvisioned && <button disabled={account.removalPending || busy || !host.status?.ready} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.action(account.id, 'initialize')}>重新初始化</button>}
      <button disabled={account.removalPending || busy || !host.status?.ready} popoverTarget={id} popoverTargetAction="hide" onClick={() => host.action(account.id, 'stop')}>停止云端浏览器</button>
    </div>
  </div>
}

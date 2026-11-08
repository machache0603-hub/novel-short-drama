import type { useAccountDeletion } from '../logic/useAccountDeletion'
import styles from '../styles/doubaoAccounts.module.css'

type Props = Omit<ReturnType<typeof useAccountDeletion>, 'begin'>
export default function DeleteAccountDialog({ target, busy, error, cancel, confirm, onCancel, setDialogEl }: Props) {
  return <dialog ref={setDialogEl} onCancel={onCancel} className={styles.deleteDialog} aria-labelledby="delete-account-title" aria-describedby="delete-account-description">
    <h2 id="delete-account-title">删除豆包账号</h2>
    <p id="delete-account-description">确认删除账号 <strong>{target?.name}</strong>？</p>
    <p>将撤销本站连接、清理服务器 Cookie、浏览器登录资料和缓存画布地址。此操作不会注销豆包账号；已生成的视频、用户资产及使用记录会保留。</p>
    <p className={styles.hint}>有未结束任务或远程登录窗口时无法删除。清理中断会自动重试，完成前不会继续派发任务。</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <footer><button disabled={busy} onClick={cancel} autoFocus>取消</button><button className={styles.deleteConfirm} disabled={busy} onClick={confirm}>{busy ? '正在删除…' : '确认删除'}</button></footer>
  </dialog>
}

import { useHostedRemote } from '../logic/useHostedRemote'
import styles from '../styles/hostedRemote.module.css'

type Props = { id: string; name: string; sessionId: string; onClose: () => void }
export default function HostedRemote({ id, name, sessionId, onClose }: Props) {
  const { setScreenEl, setDialogEl, ...ui } = useHostedRemote(id, sessionId, onClose)
  return <dialog className={styles.dialog} ref={setDialogEl} onCancel={ui.onCancel} aria-label={`云端账号：${name}`}>
    <header className={styles.header}><div><h3>{name}</h3><p role="status">{ui.message}</p></div><button onClick={onClose}>关闭登录窗口</button></header>
    <div className={styles.toolbar}><button disabled={ui.busy} onClick={ui.openDoubao}>豆包页面</button><button disabled={ui.busy} onClick={ui.openExtension}>连接检查 / 继续任务</button><span>这是服务器上的浏览器；关闭窗口保留登录状态。</span></div>
    <div className={styles.screen} ref={setScreenEl} />
  </dialog>
}

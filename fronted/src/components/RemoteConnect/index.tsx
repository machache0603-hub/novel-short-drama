import ConnectForm from './components/ConnectForm'
import DirPicker from './components/DirPicker'
import type { RemoteConnectController } from './logic/useRemoteConnect'
import styles from './styles/remoteConnect.module.css'

interface RemoteConnectProps {
  rc: RemoteConnectController
}

// RemoteConnect 远程 Linux 服务器弹窗(编辑器与资产库共用):先连接,再从根目录选要打开的目录。
export default function RemoteConnect({ rc }: RemoteConnectProps) {
  if (!rc.dialogOpen) return null
  const picking = rc.stage === 'dir'
  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && rc.closeDialog()}>
      <div
        className={`${styles.modal} ${picking ? styles.wide : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={picking ? '选择服务器目录' : '连接远程服务器'}
      >
        {picking ? <DirPicker rc={rc} /> : <ConnectForm rc={rc} />}
      </div>
    </div>
  )
}

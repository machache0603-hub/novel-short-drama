import type { ApiAccessController } from '../logic/useApiAccess'
import ApiAccessDialog from './ApiAccessDialog'
import styles from '../styles/apiAccess.module.css'

interface Props { ui: ApiAccessController }

export default function ApiKeyDialogs({ ui }: Props) {
  return <>
    {ui.creating && <ApiAccessDialog title="创建 API 密钥" busy={ui.busy} onClose={ui.closeModal}>
      <form onSubmit={ui.create}>
        <fieldset className={styles.formBody} disabled={ui.busy || ui.loading}>
          <p>密钥归属当前登录账号，API 请求使用你的余额、模型权限与并发额度。</p>
          <label>密钥名称<input autoFocus autoComplete="off" required maxLength={100} placeholder="例如 我的剪辑工具" value={ui.name} onChange={event => ui.setName(event.target.value)} /></label>
          <small>建议每个项目使用独立密钥，方便单独撤销。完整密钥仅在创建后显示一次。</small>
          {ui.formError && <p role="alert" className={styles.error}>{ui.formError}</p>}
        </fieldset>
        <footer className={styles.dialogFooter}><button type="button" onClick={ui.closeModal} disabled={ui.busy}>取消</button><button type="submit" className={styles.primary} disabled={ui.busy || ui.loading}>{ui.busy ? '创建中…' : '创建密钥'}</button></footer>
      </form>
    </ApiAccessDialog>}
    {ui.revealed && <ApiAccessDialog title="保存你的 API 密钥" busy={false} onClose={ui.closeModal}>
      <div className={styles.formBody}>
        <p>“{ui.revealed.name}”已创建。完整密钥仅显示这一次，关闭后无法再次查看。</p>
        <label>API Key<input className={styles.secret} autoComplete="off" spellCheck={false} readOnly value={ui.revealed.secret} /></label>
        <small>将密钥保存在你自己的服务器环境变量中，不要放进网页代码或公开仓库。</small>
        {ui.formError && <p role="alert" className={styles.error}>{ui.formError}</p>}
        {ui.copiedSecret && <p role="status" className={styles.success}>已复制密钥</p>}
      </div>
      <footer className={styles.dialogFooter}><button type="button" onClick={ui.closeModal}>已保存，关闭</button><button type="button" className={styles.primary} onClick={ui.copySecret}>{ui.copiedSecret ? '再次复制' : '复制密钥'}</button></footer>
    </ApiAccessDialog>}
    {ui.revokeTarget && <ApiAccessDialog title="撤销 API 密钥" busy={ui.busy} onClose={ui.closeModal}>
      <div className={styles.formBody}>
        <p>确认撤销“{ui.revokeTarget.name}”？使用该密钥的应用将无法继续请求接口，且不能恢复。已经受理的视频任务不会因此取消。</p>
        <code>{ui.revokeTarget.prefix}••••••••</code>
        {ui.formError && <p role="alert" className={styles.error}>{ui.formError}</p>}
      </div>
      <footer className={styles.dialogFooter}><button type="button" onClick={ui.closeModal} disabled={ui.busy}>取消</button><button type="button" className={styles.danger} onClick={ui.confirmRevoke} disabled={ui.busy || ui.loading}>{ui.busy ? '撤销中…' : '确认撤销'}</button></footer>
    </ApiAccessDialog>}
  </>
}

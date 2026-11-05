import type { VideoApiController } from '../logic/useVideoApi'
import VideoApiDialog from './VideoApiDialog'
import styles from '../styles/videoApi.module.css'

interface Props { ui: VideoApiController }

export default function ApiKeyDialog({ ui }: Props) {
  return <>
    {ui.keyDraft && <VideoApiDialog title="创建 API 密钥" busy={ui.busy} onClose={ui.closeModal}>
      <form onSubmit={ui.saveKey}>
        <fieldset className={styles.formBody} disabled={ui.busy}>
          <label>密钥名称<input required maxLength={100} autoFocus autoComplete="off" placeholder="例如 客户项目 A" value={ui.keyDraft.name} onChange={event => ui.changeKey('name', event.target.value)} /></label>
          <label>查找所属用户
            <span className={styles.searchRow}>
              <input value={ui.userQuery} onChange={event => ui.setUserQuery(event.target.value)} placeholder="昵称、邮箱或手机号" />
              <button type="button" onClick={ui.searchUsers} disabled={ui.userLoading}>{ui.userLoading ? '查询中…' : '查找用户'}</button>
            </span>
          </label>
          <label>所属用户
            <select required value={ui.keyDraft.userId} onChange={event => ui.changeKey('userId', event.target.value)} disabled={ui.userLoading}>
              <option value="" disabled>{ui.userLoading ? '正在读取用户…' : '请选择扣费所属用户'}</option>
              {ui.users.map(user => <option key={user.id} value={user.id}>#{user.id} · {user.nickname} · {user.email || user.phone || '未提供联系方式'}</option>)}
            </select>
            <small>只可绑定已注册且启用的用户。API 调用使用该用户的余额与并发额度。</small>
          </label>
          {ui.userTotal > 50 && <p className={styles.help}>当前显示前 50 位，共 {ui.userTotal} 位用户；请搜索定位需要绑定的账号。</p>}
          {!ui.userLoading && !ui.users.length && !ui.userError && <p className={styles.help}>未找到可选用户，请更换搜索条件。</p>}
          {ui.userError && <p className={styles.error} role="alert">{ui.userError} <button type="button" onClick={ui.searchUsers}>重试</button></p>}
          {ui.selectedUser && <p className={styles.selection}>绑定账号：{ui.selectedUser.nickname}（#{ui.selectedUser.id}）</p>}
          {ui.formError && <p className={styles.error} role="alert">{ui.formError}</p>}
        </fieldset>
        <footer className={styles.dialogFooter}>
          <button type="button" disabled={ui.busy} onClick={ui.closeModal}>取消</button>
          <button type="submit" className={styles.primary} disabled={ui.busy || !ui.keyDraft.userId || ui.userLoading}>{ui.busy ? '创建中…' : '创建密钥'}</button>
        </footer>
      </form>
    </VideoApiDialog>}
    {ui.revealed && <VideoApiDialog title="密钥已创建" busy={false} onClose={ui.closeModal}>
      <div className={styles.formBody}>
        <p className={styles.help}>“{ui.revealed.name}”的完整密钥仅显示这一次，请复制并妥善保存。关闭窗口后无法再次查看。</p>
        <label>API Key<input className={styles.secret} readOnly autoComplete="off" spellCheck={false} value={ui.revealed.secret} /></label>
        <p className={styles.help}>密钥请保存在调用方的服务器端。管理列表只显示前缀，撤销后立即失效。</p>
        {ui.formError && <p className={styles.error} role="alert">{ui.formError}</p>}
        {ui.copied && <p className={styles.success} role="status">已复制密钥</p>}
      </div>
      <footer className={styles.dialogFooter}>
        <button type="button" onClick={ui.closeModal}>已保存，关闭</button>
        <button type="button" className={styles.primary} onClick={ui.copySecret}>{ui.copied ? '再次复制' : '复制密钥'}</button>
      </footer>
    </VideoApiDialog>}
  </>
}

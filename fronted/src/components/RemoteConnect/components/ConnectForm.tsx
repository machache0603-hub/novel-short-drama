import type { RemoteConnectController } from '../logic/useRemoteConnect'
import styles from '../styles/remoteConnect.module.css'

interface ConnectFormProps {
  rc: RemoteConnectController
}

// ConnectForm 连接表单:地址/端口/用户名 + 密码或密钥。
export default function ConnectForm({ rc }: ConnectFormProps) {
  return (
    <>
      <div className={styles.head}>
        <span className={styles.mark}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="4.5" rx="1" />
            <rect x="1.5" y="9" width="13" height="4.5" rx="1" />
            <path d="M4 4.75h.01M4 11.25h.01" />
          </svg>
        </span>
        <h4>连接远程服务器</h4>
        <button className={styles.close} aria-label="关闭" onClick={rc.closeDialog}>
          ✕
        </button>
      </div>

      <p className={styles.desc}>
        通过 SSH / SFTP 连接你的 Linux 服务器,连上后可从根目录 / 开始选择要打开的目录。
        凭证只用于本次连接、不会存盘;关闭浏览器标签即失效。
      </p>

      <div className={styles.grid}>
        <label className={styles.field}>
          <span>服务器地址</span>
          <input
            className={styles.input}
            placeholder="IP 或域名,如 192.168.1.10 / files.example.com"
            value={rc.form.host}
            onChange={(e) => rc.setField('host', e.target.value)}
          />
        </label>
        <label className={`${styles.field} ${styles.narrow}`}>
          <span>端口</span>
          <input
            className={styles.input}
            placeholder="22"
            value={rc.form.port}
            onChange={(e) => rc.setField('port', e.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span>用户名</span>
          <input
            className={styles.input}
            placeholder="如 root、ubuntu"
            value={rc.form.user}
            onChange={(e) => rc.setField('user', e.target.value)}
          />
        </label>
      </div>

      <div className={styles.seg} role="group" aria-label="认证方式">
        <button
          className={styles.segBtn}
          aria-pressed={rc.form.mode === 'password'}
          onClick={() => rc.setField('mode', 'password')}
        >
          密码登录
        </button>
        <button
          className={styles.segBtn}
          aria-pressed={rc.form.mode === 'key'}
          onClick={() => rc.setField('mode', 'key')}
        >
          密钥登录
        </button>
      </div>

      {rc.form.mode === 'password' ? (
        <input
          className={styles.input}
          type="password"
          placeholder="登录密码"
          value={rc.form.password}
          onChange={(e) => rc.setField('password', e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && rc.submit()}
        />
      ) : (
        <>
          <textarea
            className={styles.keyBox}
            placeholder="粘贴私钥内容(-----BEGIN OPENSSH PRIVATE KEY----- 开头)"
            value={rc.form.privateKey}
            onChange={(e) => rc.setField('privateKey', e.target.value)}
          />
          <label className={styles.keyPick}>
            选择私钥文件…
            <input type="file" hidden onChange={rc.onKeyFile} />
          </label>
        </>
      )}

      {rc.error && <div className={styles.error}>{rc.error}</div>}

      <div className={styles.btns}>
        <span className={styles.flex} />
        <button className={styles.btn} onClick={rc.closeDialog}>
          取消
        </button>
        <button className={`${styles.btn} ${styles.primary}`} disabled={rc.connecting} onClick={rc.submit}>
          {rc.connecting ? '连接中…' : '连接'}
        </button>
      </div>
    </>
  )
}

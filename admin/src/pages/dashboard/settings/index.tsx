import { useSettings } from './logic/useSettings'
import styles from './styles/settings.module.css'

export default function SettingsPage() {
  const settings = useSettings()
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div><p className={styles.eyebrow}>SYSTEM SETTINGS</p><h1>系统设置</h1><p>管理平台的注册方式与访问入口。</p></div>
      </header>
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div><h2>邀请码注册</h2><p>用户填写手机号、密码和邀请码即可注册并自动登录。</p></div>
          <span className={styles.badge}>{settings.loading ? '加载中' : settings.saved?.inviteEnabled ? '已开启' : '未开启'}</span>
        </div>
        {settings.error && <p className={styles.error} role="alert">{settings.error}</p>}
        {settings.message && <p className={styles.message} role="status">{settings.message}</p>}
        {!settings.loading && !settings.saved && <button className={styles.secondary} onClick={settings.reload}>重新加载</button>}
        <fieldset className={styles.fields} disabled={settings.disabled}>
          <label className={styles.toggleRow}>
            <span><b>开启邀请码注册</b><small>开启后，用户端注册页增加「邀请码注册」，原有验证码注册仍可使用。</small></span>
            <input type="checkbox" role="switch" checked={settings.enabled} onChange={(e) => settings.changeEnabled(e.target.checked)} aria-label="开启邀请码注册" />
          </label>
          <div className={styles.codeField}>
            <label htmlFor="registration-invite">{settings.saved?.hasInviteCode ? '更换邀请码' : '设置邀请码'}</label>
            <div className={styles.codeRow}>
              <input id="registration-invite" value={settings.inviteCode} onChange={(e) => settings.changeCode(e.target.value)} placeholder={settings.saved?.hasInviteCode ? '已设置，留空保留当前邀请码' : '输入 8–64 位邀请码'} maxLength={64} autoComplete="off" spellCheck={false} />
              <button className={styles.secondary} onClick={settings.generateCode}>随机生成</button>
              <button className={styles.secondary} disabled={settings.copyDisabled} onClick={settings.copyCode}>复制</button>
            </div>
            <p>区分大小写，支持字母、数字、短横线和下划线。同一个邀请码可供多人注册。</p>
            <p>请在保存前复制并妥善保管，保存后无法查看原文；更换后旧邀请码失效。</p>
          </div>
          <footer className={styles.footer}>
            <p>关闭后暂停邀请码注册；已经注册的账号仍可正常登录。</p>
            <button className={styles.primary} onClick={settings.save}>{settings.saving ? '保存中…' : '保存设置'}</button>
          </footer>
        </fieldset>
      </div>
    </section>
  )
}

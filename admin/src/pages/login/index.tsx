import type { ApiAuthResp } from '../../api/user'
import Icon from '../../components/Icon'
import { useLogin } from './logic/useLogin'
import styles from './styles/login.module.css'

interface LoginPageProps {
  onAuthed: (resp: ApiAuthResp) => void
}

export default function LoginPage({ onAuthed }: LoginPageProps) {
  const lg = useLogin(onAuthed)
  return (
    <div className={styles.portal}>
      <aside className={styles.hero} aria-hidden="true">
        <span className={styles.logo}>梦</span>
        <b className={styles.heroName}>漫剧造梦场</b>
        <p className={styles.heroText}>管理工作站</p>
        <ul className={styles.points}>
          <li>用户、余额与使用记录集中管理</li>
          <li>服务商、模型分组与开放 API 一处配置</li>
          <li>豆包账号池与系统状态实时掌握</li>
        </ul>
      </aside>
      <div className={styles.card}>
        <div className={styles.brandRow}>
          <h1 className={styles.brandName}>漫剧造梦场</h1>
          <span className={styles.brandTag}>管理后台</span>
        </div>
        <p className={styles.sub}>管理工作站 · 仅限管理员进入</p>

        <div className={`${styles.field} ${lg.errAccount ? styles.err : ''}`}>
          <label className={styles.label} htmlFor="admin-login-account">
            <span>管理员账号</span>
          </label>
          <div className={styles.ctl}>
            <input
              id="admin-login-account"
              className={styles.input}
              value={lg.account}
              onChange={(e) => lg.setAccount(e.target.value)}
              placeholder="手机号或邮箱"
              autoComplete="username"
            />
          </div>
          {lg.errAccount && <p className={styles.hint}>{lg.errAccount}</p>}
        </div>

        <div className={`${styles.field} ${lg.errPassword ? styles.err : ''}`}>
          <label className={styles.label} htmlFor="admin-login-password">
            <span>密码</span>
          </label>
          <div className={styles.ctl}>
            <input
              id="admin-login-password"
              className={styles.input}
              type={lg.showPwd ? 'text' : 'password'}
              value={lg.password}
              onChange={(e) => lg.setPassword(e.target.value)}
              placeholder="请输入密码"
              autoComplete="current-password"
              onKeyDown={(e) => e.key === 'Enter' && lg.submit()}
            />
            <button
              className={styles.eye}
              onClick={lg.toggleShowPwd}
              type="button"
              aria-label={lg.showPwd ? '隐藏密码' : '显示密码'}
            >
              <Icon name={lg.showPwd ? 'eyeOff' : 'eye'} size={16} />
            </button>
          </div>
          {lg.errPassword && <p className={styles.hint}>{lg.errPassword}</p>}
        </div>

        {lg.challenge && <div className={styles.challenge}>
          <p>请完成图形验证后继续登录。</p>
          <div><img src={lg.challenge.image} alt="图形验证码" width="180" height="54" /><button disabled={lg.busy} onClick={lg.refreshChallenge}>换一张</button></div>
          <label>图片中的数字<input className={styles.input} inputMode="numeric" autoComplete="off" maxLength={6} value={lg.challengeAnswer} onChange={(e) => lg.setChallengeAnswer(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && lg.submit()} /></label>
        </div>}
        <div className={styles.rowBetween}>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={lg.remember}
              onChange={(e) => lg.setRemember(e.target.checked)}
            />
            记住我
          </label>
        </div>

        {lg.errSubmit && <p className={styles.submitErr}>{lg.errSubmit}</p>}

        <button className={styles.primary} disabled={lg.busy} onClick={lg.submit}>
          进入管理工作站
        </button>
        <p className={styles.foot}>© 2026 漫剧造梦场 · 忘记密码请在用户端找回后重试</p>
      </div>
    </div>
  )
}

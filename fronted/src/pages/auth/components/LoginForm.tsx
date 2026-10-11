import type { AuthController } from '../logic/useAuth'
import AuthField from './AuthField'
import styles from '../styles/auth.module.css'

export default function LoginForm({ auth }: { auth: AuthController }) {
  return (
    <section>
      <h2 className={styles.hello}>欢迎回来,执笔人</h2>
      <p className={styles.helloSub}>接入后同步你的工作区、工作流与资产库</p>

      <div className={styles.modeRow} role="group" aria-label="登录方式">
        <button
          className={styles.modeLink}
          aria-pressed={auth.loginMode === 'password'}
          onClick={() => auth.setLoginMode('password')}
        >
          密码登录
        </button>
        <button
          className={styles.modeLink}
          aria-pressed={auth.loginMode === 'code'}
          onClick={() => auth.setLoginMode('code')}
        >
          验证码登录
        </button>
      </div>

      <AuthField label="手机号 / 邮箱" en="ACCOUNT" error={auth.errors.loginAcc}>
        <input
          className={styles.input}
          value={auth.fields.loginAcc}
          onChange={(e) => auth.setField('loginAcc', e.target.value)}
          placeholder="请输入手机号或邮箱"
          autoComplete="username"
        />
      </AuthField>

      {auth.loginMode === 'password' ? (
        <AuthField label="密码" en="PASSKEY" error={auth.errors.loginPwd}>
          <input
            className={styles.input}
            type={auth.showPwd.loginPwd ? 'text' : 'password'}
            value={auth.fields.loginPwd}
            onChange={(e) => auth.setField('loginPwd', e.target.value)}
            placeholder="请输入密码"
            autoComplete="current-password"
          />
          <button
            className={styles.eye}
            onClick={() => auth.togglePwd('loginPwd')}
            aria-label={auth.showPwd.loginPwd ? '隐藏密码' : '显示密码'}
          >
            👁
          </button>
        </AuthField>
      ) : (
        <AuthField label="验证码" en="OTP" error={auth.errors.loginCode}>
          <input
            className={`${styles.input} ${styles.codeInput}`}
            value={auth.fields.loginCode}
            onChange={(e) => auth.setField('loginCode', e.target.value)}
            placeholder="6 位验证码"
            maxLength={6}
            inputMode="numeric"
          />
          <button
            className={styles.codeBtn}
            disabled={auth.cd.login > 0}
            onClick={() => auth.sendCodeFor('login')}
          >
            {auth.cd.login > 0 ? `重新获取 (${auth.cd.login}s)` : '获取验证码'}
          </button>
        </AuthField>
      )}

      <div className={styles.rowBetween}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={auth.remember}
            onChange={(e) => auth.setRemember(e.target.checked)}
          />
          记住我
        </label>
        <button className={styles.linkA} onClick={() => auth.goPanel('forgot')}>
          忘记密码?
        </button>
      </div>

      <button className={styles.primary} disabled={auth.busy} onClick={auth.submitLogin}>
        进入漫剧造梦场<small>SIGN IN</small>
      </button>
      <p className={styles.switchLine}>
        还没有账号?<button onClick={() => auth.goPanel('register')}>立即注册</button>
      </p>
    </section>
  )
}

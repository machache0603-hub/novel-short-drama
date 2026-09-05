import type { AuthController } from '../logic/useAuth'
import AuthField from './AuthField'
import styles from '../styles/auth.module.css'

export default function RegisterForm({ auth }: { auth: AuthController }) {
  return (
    <section>
      <h2 className={styles.hello}>缔结灵契,创建账号</h2>
      <p className={styles.helloSub}>注册即可开启你的小说短剧创作之旅</p>

      <div className={styles.seg} role="group" aria-label="注册方式">
        <button
          className={styles.segBtn}
          aria-pressed={auth.regKind === 'phone'}
          onClick={() => auth.setRegKind('phone')}
        >
          手机号注册
        </button>
        <button
          className={styles.segBtn}
          aria-pressed={auth.regKind === 'email'}
          onClick={() => auth.setRegKind('email')}
        >
          邮箱注册
        </button>
        {auth.inviteEnabled && (
          <button className={styles.segBtn} aria-pressed={auth.regInvite} onClick={() => auth.setRegKind('invite')}>
            邀请码注册
          </button>
        )}
      </div>

      {auth.registrationError && (
        <p className={styles.hint} role="alert">
          {auth.registrationError} <button className={styles.linkA} onClick={auth.refreshRegistrationOptions}>重试</button>
        </p>
      )}
      {auth.regInvite && <p className={styles.helloSub}>凭管理员提供的邀请码注册，无需短信验证码</p>}

      <AuthField label={auth.regPhone ? '手机号' : '邮箱'} en={auth.regPhone ? 'MOBILE' : 'EMAIL'} error={auth.errors.regAcc}>
        {auth.regPhone && <span className={styles.prefix}>+86</span>}
        <input
          className={styles.input}
          value={auth.fields.regAcc}
          onChange={(e) => auth.setField('regAcc', e.target.value)}
          aria-label={auth.regPhone ? '手机号' : '邮箱'}
          placeholder={auth.regPhone ? '请输入 11 位手机号' : 'name@example.com'}
          maxLength={auth.regPhone ? 11 : 254}
          inputMode={auth.regPhone ? 'numeric' : 'email'}
          autoComplete={auth.regPhone ? 'tel' : 'email'}
        />
      </AuthField>

      {!auth.regInvite && <AuthField label={auth.regPhone ? '短信验证码' : '邮箱验证码'} en="OTP" error={auth.errors.regCode}>
        <input
          className={`${styles.input} ${styles.codeInput}`}
          value={auth.fields.regCode}
          onChange={(e) => auth.setField('regCode', e.target.value)}
          placeholder="6 位验证码"
          maxLength={6}
          inputMode="numeric"
        />
        <button
          className={styles.codeBtn}
          disabled={auth.cd.register > 0}
          onClick={() => auth.sendCodeFor('register')}
        >
          {auth.cd.register > 0 ? `重新获取 (${auth.cd.register}s)` : auth.regPhone ? '获取验证码' : '发送验证码'}
        </button>
      </AuthField>}

      <AuthField label="设置密码" en="PASSKEY" error={auth.errors.regPwd}>
        <input
          className={styles.input}
          type={auth.showPwd.regPwd ? 'text' : 'password'}
          value={auth.fields.regPwd}
          onChange={(e) => auth.setField('regPwd', e.target.value)}
          placeholder="8–32 位,需含字母和数字"
          autoComplete="new-password"
          aria-label="设置密码"
        />
        <button
          className={styles.eye}
          onClick={() => auth.togglePwd('regPwd')}
          aria-label={auth.showPwd.regPwd ? '隐藏密码' : '显示密码'}
        >
          👁
        </button>
      </AuthField>
      {auth.regStrength.level > 0 && (
        <div className={`${styles.meter} ${styles['lv' + auth.regStrength.level]}`}>
          <span className={styles.meterBars}>
            <i />
            <i />
            <i />
          </span>
          <span className={styles.meterTxt}>{auth.regStrength.text}</span>
        </div>
      )}

      {auth.regInvite && (
        <AuthField label="邀请码" en="INVITE CODE" error={auth.errors.regInvite}>
          <input
            className={styles.input}
            value={auth.fields.regInvite}
            onChange={(e) => auth.setField('regInvite', e.target.value)}
            placeholder="请输入管理员提供的邀请码"
            aria-label="邀请码"
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
          />
        </AuthField>
      )}

      <div className={`${styles.agree} ${auth.errors.agree ? styles.err : ''}`}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={auth.agree}
            onChange={(e) => auth.setAgree(e.target.checked)}
          />
          <span>
            我已阅读并同意
            <a className={styles.linkA} href="#/auth" onClick={(e) => e.preventDefault()}>
              《用户协议》
            </a>
            与
            <a className={styles.linkA} href="#/auth" onClick={(e) => e.preventDefault()}>
              《隐私政策》
            </a>
          </span>
        </label>
        {auth.errors.agree && <p className={styles.hint}>{auth.errors.agree}</p>}
      </div>

      <button className={styles.primary} disabled={auth.busy} onClick={auth.submitRegister}>
        缔约注册<small>SIGN UP</small>
      </button>
      <p className={styles.switchLine}>
        已有账号?<button onClick={() => auth.goPanel('login')}>去登录</button>
      </p>
    </section>
  )
}

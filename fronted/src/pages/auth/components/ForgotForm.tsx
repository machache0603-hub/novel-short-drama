import type { AuthController } from '../logic/useAuth'
import AuthField from './AuthField'
import styles from '../styles/auth.module.css'

export default function ForgotForm({ auth }: { auth: AuthController }) {
  const phone = auth.fpKind === 'phone'
  return (
    <section>
      <div className={styles.backRow}>
        <button onClick={() => auth.goPanel('login')}>← 返回登录</button>
      </div>
      <h2 className={styles.hello}>找回密码</h2>
      <p className={styles.helloSub}>验证身份后即可重铸你的密钥</p>

      <div className={styles.steps} data-step={auth.fpStep}>
        <div className={`${styles.stepNode} ${auth.fpStep === 1 ? styles.on : ''} ${auth.fpStep > 1 ? styles.done : ''}`}>
          <span className={styles.stepDot}>01</span>
          <span className={styles.stepTxt}>验证身份</span>
        </div>
        <div className={`${styles.stepLine} ${auth.fpStep > 1 ? styles.lit : ''}`} />
        <div className={`${styles.stepNode} ${auth.fpStep === 2 ? styles.on : ''} ${auth.fpStep > 2 ? styles.done : ''}`}>
          <span className={styles.stepDot}>02</span>
          <span className={styles.stepTxt}>重置密码</span>
        </div>
        <div className={`${styles.stepLine} ${auth.fpStep > 2 ? styles.lit : ''}`} />
        <div className={`${styles.stepNode} ${auth.fpStep === 3 ? styles.on : ''}`}>
          <span className={styles.stepDot}>03</span>
          <span className={styles.stepTxt}>完成</span>
        </div>
      </div>

      {auth.fpStep === 1 && (
        <div>
          <div className={styles.seg} role="group" aria-label="找回方式">
            <button className={styles.segBtn} aria-pressed={phone} onClick={() => auth.setFpKind('phone')}>
              手机号找回
            </button>
            <button className={styles.segBtn} aria-pressed={!phone} onClick={() => auth.setFpKind('email')}>
              邮箱找回
            </button>
          </div>

          <AuthField label={phone ? '手机号' : '邮箱'} en="ACCOUNT" error={auth.errors.fpAcc}>
            {phone && <span className={styles.prefix}>+86</span>}
            <input
              className={styles.input}
              value={auth.fields.fpAcc}
              onChange={(e) => auth.setField('fpAcc', e.target.value)}
              placeholder={phone ? '请输入注册时的手机号' : '请输入注册时的邮箱'}
              maxLength={phone ? 11 : 254}
              inputMode={phone ? 'numeric' : 'email'}
            />
          </AuthField>

          <AuthField label="验证码" en="OTP" error={auth.errors.fpCode}>
            <input
              className={`${styles.input} ${styles.codeInput}`}
              value={auth.fields.fpCode}
              onChange={(e) => auth.setField('fpCode', e.target.value)}
              placeholder="6 位验证码"
              maxLength={6}
              inputMode="numeric"
            />
            <button
              className={styles.codeBtn}
              disabled={auth.cd.reset > 0}
              onClick={() => auth.sendCodeFor('reset')}
            >
              {auth.cd.reset > 0 ? `重新获取 (${auth.cd.reset}s)` : '获取验证码'}
            </button>
          </AuthField>

          <button className={styles.primary} onClick={auth.fpVerifyNext}>
            验证并继续<small>VERIFY</small>
          </button>
        </div>
      )}

      {auth.fpStep === 2 && (
        <div>
          <AuthField label="新密码" en="NEW PASSKEY" error={auth.errors.fpPwd}>
            <input
              className={styles.input}
              type={auth.showPwd.fpPwd ? 'text' : 'password'}
              value={auth.fields.fpPwd}
              onChange={(e) => auth.setField('fpPwd', e.target.value)}
              placeholder="8–32 位,需含字母和数字"
              autoComplete="new-password"
            />
            <button
              className={styles.eye}
              onClick={() => auth.togglePwd('fpPwd')}
              aria-label={auth.showPwd.fpPwd ? '隐藏密码' : '显示密码'}
            >
              👁
            </button>
          </AuthField>
          {auth.fpStrength.level > 0 && (
            <div className={`${styles.meter} ${styles['lv' + auth.fpStrength.level]}`}>
              <span className={styles.meterBars}>
                <i />
                <i />
                <i />
              </span>
              <span className={styles.meterTxt}>{auth.fpStrength.text}</span>
            </div>
          )}

          <AuthField label="确认新密码" en="CONFIRM" error={auth.errors.fpPwd2}>
            <input
              className={styles.input}
              type={auth.showPwd.fpPwd2 ? 'text' : 'password'}
              value={auth.fields.fpPwd2}
              onChange={(e) => auth.setField('fpPwd2', e.target.value)}
              placeholder="请再次输入新密码"
              autoComplete="new-password"
            />
            <button
              className={styles.eye}
              onClick={() => auth.togglePwd('fpPwd2')}
              aria-label={auth.showPwd.fpPwd2 ? '隐藏密码' : '显示密码'}
            >
              👁
            </button>
          </AuthField>

          <button className={styles.primary} disabled={auth.busy} onClick={auth.submitReset}>
            重铸密钥<small>RESET</small>
          </button>
        </div>
      )}

      {auth.fpStep === 3 && (
        <div className={styles.doneWrap}>
          <div className={styles.doneRing}>✓</div>
          <p className={styles.doneTitle}>密钥已重铸</p>
          <p className={styles.doneSub}>新密码即刻生效,请使用新密码重新登录</p>
          <button className={styles.primary} onClick={() => auth.goPanel('login')}>
            返回登录<small>SIGN IN</small>
          </button>
        </div>
      )}
    </section>
  )
}

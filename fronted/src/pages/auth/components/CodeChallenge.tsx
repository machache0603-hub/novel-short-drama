import type { AuthController } from '../logic/useAuth'
import styles from '../styles/codeChallenge.module.css'

export default function CodeChallenge({ auth }: { auth: AuthController }) {
  if (!auth.challenge) return null
  return (
    <div className={styles.overlay}>
      <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="code-challenge-title">
        <h2 id="code-challenge-title">图形验证</h2>
        <p>请输入图片中的 6 位数字，再发送验证码。</p>
        <img src={auth.challenge.image} alt="图形验证码" width="180" height="54" />
        <label>图片中的数字<input autoFocus inputMode="numeric" autoComplete="off" maxLength={6} value={auth.challengeAnswer} onChange={(event) => auth.setChallengeAnswer(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && auth.submitChallenge()} /></label>
        <div className={styles.actions}>
          <button disabled={auth.codeBusy} onClick={auth.closeChallenge}>取消</button>
          <button disabled={auth.codeBusy || auth.challengeAnswer.length !== 6} onClick={auth.submitChallenge}>{auth.codeBusy ? '发送中…' : '验证并发送'}</button>
        </div>
      </section>
    </div>
  )
}

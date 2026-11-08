import type { ApiAuthResp } from '../../api/user'
import ForgotForm from './components/ForgotForm'
import LoginForm from './components/LoginForm'
import RegisterForm from './components/RegisterForm'
import StarDome from './components/StarDome'
import CodeChallenge from './components/CodeChallenge'
import { useAuth } from './logic/useAuth'
import styles from './styles/auth.module.css'

interface AuthPageProps {
  onAuthed: (resp: ApiAuthResp) => void
}

export default function AuthPage({ onAuthed }: AuthPageProps) {
  const auth = useAuth(onAuthed)
  return (
    <div className={styles.portal}>
      <CodeChallenge auth={auth} />
      <StarDome />
      <div className={styles.gridFloor} aria-hidden="true" />

      <div className={styles.hudTop} aria-hidden="true">
        <span>
          <b>漫剧造梦场</b> STATION · AUTH GATE
        </span>
        <span className={styles.hudMid}>
          灵枢引擎 <b>v2.7.0</b> · 星轨同步 <b>99.4%</b>
        </span>
        <span>
          <span className={styles.hudDot}>◉</span> 阵法在线
        </span>
      </div>
      <div className={styles.hudBot} aria-hidden="true">
        <span>
          SEC-LAYER <b>PBKDF2 · BEARER</b>
        </span>
        <span className={styles.hudMid}>
          坐标 <b>RA 11h03m · DEC +61°45'</b>(天枢)
        </span>
        <span>© 2026 漫剧造梦场</span>
      </div>

      <div className={styles.stage}>
        <section className={styles.brand}>
          <p className={styles.brandEyebrow}>智能创作工作站</p>
          <h1 className={styles.brandName}>漫剧造梦场</h1>
          <p className={styles.brandLine}>
            笔落星河起,<em>文成万镜开</em>
          </p>
          <p className={styles.brandSub}>小说 · 分镜 · 短剧,一座法阵内完成</p>
          <div className={styles.sysRows} aria-hidden="true">
            <div className={styles.sysRow}>
              <i />
              <span>漫剧造梦场编辑器 · 灵文高亮</span>
              <span className={styles.sysBar}>
                <b className={styles.barA} />
              </span>
            </div>
            <div className={`${styles.sysRow} ${styles.gold}`}>
              <i />
              <span>分镜工作流 · 星链编排</span>
              <span className={styles.sysBar}>
                <b className={styles.barB} />
              </span>
            </div>
            <div className={`${styles.sysRow} ${styles.violet}`}>
              <i />
              <span>素材资产库 · 万象归藏</span>
              <span className={styles.sysBar}>
                <b className={styles.barC} />
              </span>
            </div>
          </div>
        </section>

        <div className={styles.authCol}>
          <div className={styles.card}>
            <span className={`${styles.corner} ${styles.tl}`} />
            <span className={`${styles.corner} ${styles.tr}`} />
            <span className={`${styles.corner} ${styles.bl}`} />
            <span className={`${styles.corner} ${styles.br}`} />
            <div className={styles.gateTag}>账 号 认 证</div>

            {auth.panel !== 'forgot' && (
              <div className={styles.tabs} role="tablist" aria-label="登录或注册">
                <button
                  className={styles.tab}
                  role="tab"
                  aria-selected={auth.panel === 'login'}
                  onClick={() => auth.goPanel('login')}
                >
                  登 录
                </button>
                <button
                  className={styles.tab}
                  role="tab"
                  aria-selected={auth.panel === 'register'}
                  onClick={() => auth.goPanel('register')}
                >
                  注 册
                </button>
              </div>
            )}

            {auth.panel === 'login' && <LoginForm auth={auth} />}
            {auth.panel === 'register' && <RegisterForm auth={auth} />}
            {auth.panel === 'forgot' && <ForgotForm auth={auth} />}
          </div>
          <p className={styles.authFoot}>未注册的手机号 / 邮箱可用验证码登录,验证后自动创建账号</p>
        </div>
      </div>

      {auth.toastMsg && (
        <div className={styles.toast} role="status">
          {auth.toastMsg}
        </div>
      )}
    </div>
  )
}

// 管理端登录页主 hook:账号 + 密码登录,要求管理员角色。
import { useRef, useState } from 'react'
import { loginUser, logoutUser, fetchLoginChallenge, type ApiAuthResp } from '../../../api/user'
import { ApiError } from '../../../api/http'

const rePhone = /^1[3-9]\d{9}$/
const reEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export interface LoginController {
  challenge: { id: string; image: string } | null
  challengeAnswer: string
  setChallengeAnswer: (value: string) => void
  refreshChallenge: () => void
  account: string
  setAccount: (v: string) => void
  password: string
  setPassword: (v: string) => void
  remember: boolean
  setRemember: (v: boolean) => void
  showPwd: boolean
  toggleShowPwd: () => void
  errAccount: string
  errPassword: string
  errSubmit: string
  busy: boolean
  submit: () => void
}

export function useLogin(onAuthed: (resp: ApiAuthResp) => void): LoginController {
  const [account, setAccountState] = useState('')
  const [password, setPasswordState] = useState('')
  const [remember, setRemember] = useState(true)
  const [showPwd, setShowPwd] = useState(false)
  const [errAccount, setErrAccount] = useState('')
  const [errPassword, setErrPassword] = useState('')
  const [errSubmit, setErrSubmit] = useState('')
  const [busy, setBusy] = useState(false)
  const [challenge, setChallenge] = useState<LoginController['challenge']>(null)
  const [challengeAnswer, setChallengeAnswer] = useState('')
  const pending = useRef(false)
  const accountRevision = useRef(0)

  async function loadChallenge(acc: string, revision: number) {
    setChallengeAnswer('')
    const next = await fetchLoginChallenge(acc)
    if (revision === accountRevision.current) setChallenge(next)
  }

  async function refreshChallenge() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try { await loadChallenge(account.trim(), accountRevision.current) }
    catch (e) { setErrSubmit(e instanceof Error ? e.message : '图形验证加载失败') }
    finally { pending.current = false; setBusy(false) }
  }

  async function submit() {
    if (pending.current) return
    const acc = account.trim()
    const badAcc = rePhone.test(acc) || reEmail.test(acc) ? '' : '请输入正确的手机号或邮箱'
    const badPwd = password ? '' : '密码不能为空'
    setErrAccount(badAcc)
    setErrPassword(badPwd)
    setErrSubmit('')
    if (badAcc || badPwd) return
    if (challenge && !/^\d{6}$/.test(challengeAnswer)) { setErrSubmit('请输入图片中的 6 位数字'); return }
    pending.current = true
    const revision = accountRevision.current
    setBusy(true)
    try {
      const resp = await loginUser(acc, password, remember, challenge ? { captchaId: challenge.id, captchaAnswer: challengeAnswer } : undefined)
      if (resp.user.role !== 'admin') {
		// 登录接口已写入 HttpOnly Cookie，普通用户必须立即服务端登出。
		await logoutUser().catch(() => {})
        setErrSubmit('该账号不是管理员,无法进入管理工作站')
        return
      }
      onAuthed(resp)
    } catch (e) {
      setErrSubmit(e instanceof Error ? e.message : '登录失败')
      if (e instanceof ApiError && (e.code === 20025 || challenge && e.code === 20006)) {
        try { await loadChallenge(acc, revision) }
        catch (error) { setErrSubmit(error instanceof Error ? error.message : '图形验证加载失败') }
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return {
    challenge, challengeAnswer, setChallengeAnswer, refreshChallenge: () => void refreshChallenge(),
    account,
    setAccount: (v) => {
      accountRevision.current++
      setChallenge(null)
      setChallengeAnswer('')
      setAccountState(v)
      setErrAccount('')
      setErrSubmit('')
    },
    password,
    setPassword: (v) => {
      setPasswordState(v)
      setErrPassword('')
      setErrSubmit('')
    },
    remember,
    setRemember,
    showPwd,
    toggleShowPwd: () => setShowPwd((s) => !s),
    errAccount,
    errPassword,
    errSubmit,
    busy,
    submit: () => void submit(),
  }
}

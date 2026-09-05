// 管理端登录页主 hook:账号 + 密码登录,要求管理员角色。
import { useState } from 'react'
import { loginUser, logoutUser, type ApiAuthResp } from '../../../api/user'

const rePhone = /^1[3-9]\d{9}$/
const reEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export interface LoginController {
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

  async function submit() {
    const acc = account.trim()
    const badAcc = rePhone.test(acc) || reEmail.test(acc) ? '' : '请输入正确的手机号或邮箱'
    const badPwd = password ? '' : '密码不能为空'
    setErrAccount(badAcc)
    setErrPassword(badPwd)
    setErrSubmit('')
    if (badAcc || badPwd) return
    setBusy(true)
    try {
      const resp = await loginUser(acc, password, remember)
      if (resp.user.role !== 'admin') {
		// 登录接口已写入 HttpOnly Cookie，普通用户必须立即服务端登出。
		await logoutUser().catch(() => {})
        setErrSubmit('该账号不是管理员,无法进入管理工作站')
        return
      }
      onAuthed(resp)
    } catch (e) {
      setErrSubmit(e instanceof Error ? e.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  return {
    account,
    setAccount: (v) => {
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

// 星穹门户主 hook:登录 / 注册 / 找回密码三面板的全部状态与回调。
// 验证码倒计时、面板切换等全部事件驱动,不用 effect 监听 state(React Compiler 约束)。
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchRegistrationOptions,
  registerWithInvite,
  loginUser,
  registerUser,
  resetPassword,
  sendCode,
  type ApiAuthResp,
} from '../../../api/user'
import type {
  AccountKind,
  AuthPanel,
  CodeScene,
  ErrorMap,
  FieldKey,
  FieldMap,
  ForgotStep,
  LoginMode,
  PwdStrength,
  RegisterKind,
} from './types'
import { accountKind, isValidPassword, pwdStrength, reCode, validAccountOfKind } from './validators'

const EMPTY_FIELDS: FieldMap = {
  loginAcc: '',
  loginPwd: '',
  loginCode: '',
  regAcc: '',
  regCode: '',
  regPwd: '',
  regInvite: '',
  fpAcc: '',
  fpCode: '',
  fpPwd: '',
  fpPwd2: '',
}

const MSG_BAD_ACCOUNT = '请输入正确的手机号或邮箱'
const MSG_BAD_PHONE = '手机号格式不正确'
const MSG_BAD_EMAIL = '邮箱格式不正确'
const MSG_BAD_CODE = '请输入 6 位数字验证码'
const MSG_WEAK_PWD = '密码需 8–32 位,且同时包含字母和数字'

export interface AuthController {
  panel: AuthPanel
  goPanel: (p: AuthPanel) => void
  loginMode: LoginMode
  setLoginMode: (m: LoginMode) => void
  regKind: RegisterKind
  regPhone: boolean
  regInvite: boolean
  inviteEnabled: boolean
  registrationError: string
  refreshRegistrationOptions: () => void
  setRegKind: (k: RegisterKind) => void
  fpKind: AccountKind
  setFpKind: (k: AccountKind) => void
  fpStep: ForgotStep
  fields: FieldMap
  setField: (key: FieldKey, value: string) => void
  errors: ErrorMap
  showPwd: Partial<Record<FieldKey, boolean>>
  togglePwd: (key: FieldKey) => void
  remember: boolean
  setRemember: (v: boolean) => void
  agree: boolean
  setAgree: (v: boolean) => void
  cd: Record<CodeScene, number>
  busy: boolean
  toastMsg: string
  regStrength: PwdStrength
  fpStrength: PwdStrength
  sendCodeFor: (scene: CodeScene) => void
  submitLogin: () => void
  submitRegister: () => void
  fpVerifyNext: () => void
  submitReset: () => void
}

export function useAuth(onAuthed: (resp: ApiAuthResp) => void): AuthController {
  const [panel, setPanel] = useState<AuthPanel>('login')
  const [loginMode, setLoginMode] = useState<LoginMode>('password')
  const [regKind, setRegKindState] = useState<RegisterKind>('phone')
  const [inviteEnabled, setInviteEnabled] = useState(false)
  const [registrationError, setRegistrationError] = useState('')
  const [fpKind, setFpKindState] = useState<AccountKind>('phone')
  const [fpStep, setFpStep] = useState<ForgotStep>(1)
  const [fields, setFields] = useState<FieldMap>(EMPTY_FIELDS)
  const [errors, setErrors] = useState<ErrorMap>({})
  const [showPwd, setShowPwd] = useState<Partial<Record<FieldKey, boolean>>>({})
  const [remember, setRemember] = useState(true)
  const [agree, setAgree] = useState(false)
  const [cd, setCd] = useState<Record<CodeScene, number>>({ login: 0, register: 0, reset: 0 })
  const [busy, setBusy] = useState(false)
  const [toastMsg, setToastMsg] = useState('')

  const cdTimers = useRef<Record<CodeScene, number>>({ login: 0, register: 0, reset: 0 })
  const toastTimer = useRef(0)

  const refreshRegistrationOptions = useCallback(async () => {
    try {
      const options = await fetchRegistrationOptions()
      setInviteEnabled(options.inviteEnabled)
      setRegistrationError('')
      if (!options.inviteEnabled) setRegKindState((kind) => kind === 'invite' ? 'phone' : kind)
    } catch {
      setRegistrationError('注册方式加载失败，请重试')
    }
  }, [])

  useEffect(() => {
    const refresh = () => void refreshRegistrationOptions()
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refreshRegistrationOptions])

  // 卸载时清理计时器(cleanup 内无 setState,符合约束)
  useEffect(() => {
    const timers = cdTimers.current
    return () => {
      Object.values(timers).forEach((t) => window.clearInterval(t))
      window.clearTimeout(toastTimer.current)
    }
  }, [])

  function toast(msg: string) {
    setToastMsg(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToastMsg(''), 3200)
  }

  function setField(key: FieldKey, value: string) {
    setFields((f) => ({ ...f, [key]: value }))
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e))
  }

  function goPanel(p: AuthPanel) {
    setPanel(p)
    setErrors({})
    if (p === 'forgot') setFpStep(1)
    if (p === 'register') void refreshRegistrationOptions()
  }

  function setRegKind(k: RegisterKind) {
    if (k === 'invite' && !inviteEnabled) return
    setRegKindState(k)
    setFields((f) => ({ ...f, regAcc: '', regCode: '', regInvite: '' }))
    setErrors({})
  }

  function setFpKind(k: AccountKind) {
    setFpKindState(k)
    setFields((f) => ({ ...f, fpAcc: '', fpCode: '' }))
    setErrors((e) => ({ ...e, fpAcc: undefined, fpCode: undefined }))
  }

  function togglePwd(key: FieldKey) {
    setShowPwd((s) => ({ ...s, [key]: !s[key] }))
  }

  function startCountdown(scene: CodeScene) {
    setCd((c) => ({ ...c, [scene]: 60 }))
    window.clearInterval(cdTimers.current[scene])
    cdTimers.current[scene] = window.setInterval(() => {
      setCd((c) => {
        const left = c[scene] - 1
        if (left <= 0) window.clearInterval(cdTimers.current[scene])
        return { ...c, [scene]: Math.max(0, left) }
      })
    }, 1000)
  }

  // 各场景对应的账号输入框与校验方式
  function sceneAccount(scene: CodeScene): { key: FieldKey; codeKey: FieldKey; error?: string } {
    if (scene === 'login') {
      const v = fields.loginAcc.trim()
      return { key: 'loginAcc', codeKey: 'loginCode', error: accountKind(v) ? undefined : MSG_BAD_ACCOUNT }
    }
    if (scene === 'register') {
      const v = fields.regAcc.trim()
      const kind = regKind === 'email' ? 'email' : 'phone'
      const bad = kind === 'phone' ? MSG_BAD_PHONE : MSG_BAD_EMAIL
      return { key: 'regAcc', codeKey: 'regCode', error: validAccountOfKind(v, kind) ? undefined : bad }
    }
    const v = fields.fpAcc.trim()
    const bad = fpKind === 'phone' ? MSG_BAD_PHONE : MSG_BAD_EMAIL
    return { key: 'fpAcc', codeKey: 'fpCode', error: validAccountOfKind(v, fpKind) ? undefined : bad }
  }

  async function sendCodeFor(scene: CodeScene) {
    const { key, codeKey, error } = sceneAccount(scene)
    if (error) {
      setErrors((e) => ({ ...e, [key]: error }))
      return
    }
    try {
      const resp = await sendCode(fields[key].trim(), scene)
      startCountdown(scene)
      if (resp.devCode) {
        // 未接入短信/邮件服务商:验证码直接回填,便于体验完整流程
        setFields((f) => ({ ...f, [codeKey]: resp.devCode ?? '' }))
        toast(`验证码已发送并自动填入(测试模式:${resp.devCode})`)
      } else {
        toast('验证码已发送,请查收')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '验证码发送失败')
    }
  }

  async function submitLogin() {
    const acc = fields.loginAcc.trim()
    const errs: ErrorMap = {}
    if (!accountKind(acc)) errs.loginAcc = MSG_BAD_ACCOUNT
    if (loginMode === 'password' && !fields.loginPwd) errs.loginPwd = '密码不能为空'
    if (loginMode === 'code' && !reCode.test(fields.loginCode.trim())) errs.loginCode = MSG_BAD_CODE
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    setBusy(true)
    try {
      const resp = await loginUser({
        mode: loginMode,
        account: acc,
        password: fields.loginPwd,
        code: fields.loginCode.trim(),
        remember,
      })
      toast('登录成功,正在进入工作台')
      onAuthed(resp)
    } catch (e) {
      toast(e instanceof Error ? e.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  async function submitRegister() {
    if (busy) return
    const acc = fields.regAcc.trim()
    const errs: ErrorMap = {}
    const kind = regKind === 'email' ? 'email' : 'phone'
    if (!validAccountOfKind(acc, kind)) errs.regAcc = kind === 'phone' ? MSG_BAD_PHONE : MSG_BAD_EMAIL
    if (regKind === 'invite') {
      if (!inviteEnabled) errs.regInvite = '邀请码注册暂未开启'
      else if (!fields.regInvite.trim()) errs.regInvite = '请输入邀请码'
    } else if (!reCode.test(fields.regCode.trim())) errs.regCode = MSG_BAD_CODE
    if (!isValidPassword(fields.regPwd)) errs.regPwd = MSG_WEAK_PWD
    if (!agree) errs.agree = '请先阅读并勾选同意协议'
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    setBusy(true)
    try {
      const resp = regKind === 'invite'
        ? await registerWithInvite(acc, fields.regPwd, fields.regInvite.trim())
        : await registerUser(acc, fields.regCode.trim(), fields.regPwd)
      toast('注册成功,已自动登录')
      onAuthed(resp)
    } catch (e) {
      toast(e instanceof Error ? e.message : '注册失败')
      void refreshRegistrationOptions()
    } finally {
      setBusy(false)
    }
  }

  // 找回密码第一步:本地校验账号与验证码格式后进入第二步(验证码在最终提交时消费)
  function fpVerifyNext() {
    const errs: ErrorMap = {}
    if (!validAccountOfKind(fields.fpAcc.trim(), fpKind)) {
      errs.fpAcc = fpKind === 'phone' ? MSG_BAD_PHONE : MSG_BAD_EMAIL
    }
    if (!reCode.test(fields.fpCode.trim())) errs.fpCode = MSG_BAD_CODE
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    setFpStep(2)
  }

  async function submitReset() {
    const errs: ErrorMap = {}
    if (!isValidPassword(fields.fpPwd)) errs.fpPwd = MSG_WEAK_PWD
    if (!fields.fpPwd2 || fields.fpPwd2 !== fields.fpPwd) errs.fpPwd2 = '两次输入的密码不一致'
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    setBusy(true)
    try {
      await resetPassword(fields.fpAcc.trim(), fields.fpCode.trim(), fields.fpPwd)
      setFpStep(3)
    } catch (e) {
      const msg = e instanceof Error ? e.message : '重置失败'
      if (msg.includes('验证码')) {
        // 验证码在最终提交时才消费,错误/过期时退回第一步重新获取
        setFpStep(1)
        setErrors({ fpCode: msg })
      }
      toast(msg)
    } finally {
      setBusy(false)
    }
  }

  return {
    panel,
    goPanel,
    loginMode,
    setLoginMode,
    regKind,
    regPhone: regKind !== 'email',
    regInvite: regKind === 'invite',
    inviteEnabled,
    registrationError,
    refreshRegistrationOptions: () => void refreshRegistrationOptions(),
    setRegKind,
    fpKind,
    setFpKind,
    fpStep,
    fields,
    setField,
    errors,
    showPwd,
    togglePwd,
    remember,
    setRemember,
    agree,
    setAgree,
    cd,
    busy,
    toastMsg,
    regStrength: pwdStrength(fields.regPwd),
    fpStrength: pwdStrength(fields.fpPwd),
    sendCodeFor: (scene) => void sendCodeFor(scene),
    submitLogin: () => void submitLogin(),
    submitRegister: () => void submitRegister(),
    fpVerifyNext,
    submitReset: () => void submitReset(),
  }
}

// 星穹门户(登录 / 注册 / 找回密码)的类型定义。
export type AuthPanel = 'login' | 'register' | 'forgot'
export type LoginMode = 'password' | 'code'
export type AccountKind = 'phone' | 'email'
export type RegisterKind = AccountKind | 'invite'
export type CodeScene = 'login' | 'register' | 'reset'
export type ForgotStep = 1 | 2 | 3

export type FieldKey =
  | 'loginAcc'
  | 'loginPwd'
  | 'loginCode'
  | 'regAcc'
  | 'regCode'
  | 'regPwd'
  | 'regInvite'
  | 'fpAcc'
  | 'fpCode'
  | 'fpPwd'
  | 'fpPwd2'

export type FieldMap = Record<FieldKey, string>
export type ErrorMap = Partial<Record<FieldKey | 'agree', string>>

export interface PwdStrength {
  level: 0 | 1 | 2 | 3
  text: string
}

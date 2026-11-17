import type { BrowserPool, PoolAccount, PoolAccountUpdate, PoolModel, PoolSettings } from '../../../../api/browserPool'

export const poolModels: { id: PoolModel; label: string }[] = [
  { id: 'seedance-2.0', label: 'Seedance 2.0' },
  { id: 'seedance-2.0-fast', label: 'Seedance 2.0 Fast' },
]
export type PoolSettingsForm = { kind: 'pool'; enabled: boolean; concurrency: string; prepareConcurrency: string; standard: string; fast: string; revision: number; pricedModels?: PoolModel[] }
export type PoolAccountForm = { kind: 'account'; id: string; name: string; enabled: boolean; priority: string; models: PoolModel[]; revision: number }
export type ConfigurationForm = PoolSettingsForm | PoolAccountForm

export function withPreviousStatistics(previous: BrowserPool | null, value: BrowserPool): BrowserPool {
  if (!previous || previous.nextReset !== value.nextReset) return value
  const accounts = new Map(previous.accounts.map(account => [account.id, account.statistics]))
  return { ...value, statisticsSince: previous.statisticsSince, statisticsUntil: previous.statisticsUntil,
    statisticsError: previous.statisticsError, unattributedSuccesses: previous.unattributedSuccesses,
    accounts: value.accounts.map(account => ({ ...account, statistics: accounts.get(account.id) })) }
}

export function poolSettingsForm(pool: BrowserPool): PoolSettingsForm {
  return { kind: 'pool', enabled: pool.enabled, concurrency: String(pool.concurrency), prepareConcurrency: String(pool.prepareConcurrency || 30), standard: pool.prices['seedance-2.0'] ?? '', fast: pool.prices['seedance-2.0-fast'] ?? '', revision: pool.revision, pricedModels: pool.pricedModels }
}
export function poolAccountForm(account: PoolAccount, revision: number): PoolAccountForm {
  return { kind: 'account', id: account.id, name: account.name, enabled: account.enabled, priority: String(account.priority), models: [...account.models], revision }
}
export function accountEnableIssue(account?: PoolAccount, now = Date.now()) {
  if (!account || account.removalPending) return '账号已移除或正在删除，不能启用'
  if (!account.hosted || !account.hostProvisioned) return '请先初始化服务器账号'
  if (account.hostSession?.status !== 'valid' || !account.hostSession.checkedAt || now - account.hostSession.checkedAt >= 35 * 60000) return '请先检查登录状态，确认登录可用后再启用'
  return ''
}
export function configurationIssue(form: ConfigurationForm, account?: PoolAccount) {
  if (form.kind === 'pool') {
    if (!/^\d+$/.test(form.prepareConcurrency) || Number(form.prepareConcurrency) < 1 || Number(form.prepareConcurrency) > 100) return '转发准备并发上限须为 1–100 的整数'
    if (!/^\d+$/.test(form.concurrency) || Number(form.concurrency) < 1 || Number(form.concurrency) > 16) return '同时生成数须为 1–16 的整数'
    if ([form.standard, form.fast].some(value => value.trim() && (!/^\d+(?:\.\d{1,6})?$/.test(value.trim()) || Number(value) <= 0))) return '按次价格须大于 0，最多六位小数；留空则不开放该型号'
    if (form.enabled && !form.standard.trim() && !form.fast.trim() && !form.pricedModels?.length) return '启用网站账号池前，请至少发布一个型号的售价'
    return ''
  }
  if (!account || account.removalPending) return '账号已移除或正在删除，请关闭设置并刷新列表'
  if (!form.name.trim() || [...form.name.trim()].length > 40) return '账号名称须为 1–40 个字符'
  if (!/^\d+$/.test(form.priority) || Number(form.priority) > 999) return '优先级须为 0–999 的整数'
  if (!form.models.length) return '请至少选择一个可用型号'
  return form.enabled ? accountEnableIssue(account) : ''
}
export function poolSettingsPayload(form: PoolSettingsForm): PoolSettings {
  return { enabled: form.enabled, concurrency: Number(form.concurrency), prepareConcurrency: Number(form.prepareConcurrency), revision: form.revision, prices: { 'seedance-2.0': form.standard.trim(), 'seedance-2.0-fast': form.fast.trim() } }
}
export function poolAccountPayload(form: PoolAccountForm): PoolAccountUpdate {
  return { name: form.name.trim(), enabled: form.enabled, priority: Number(form.priority), models: [...form.models], revision: form.revision }
}

import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, SyntheticEvent } from 'react'
import { fetchBrowserPool, resumePoolAccount, saveBrowserPool, savePoolAccount } from '../../../../api/browserPool'
import type { BrowserPool, PoolAccount, PoolModel } from '../../../../api/browserPool'
import { accountEnableIssue, configurationIssue, poolAccountForm, poolAccountPayload, poolModels, poolSettingsForm, poolSettingsPayload } from './poolConfiguration'
import type { ConfigurationForm } from './poolConfiguration'

export function usePoolConfiguration(data: BrowserPool | null, onChanged: (value: BrowserPool, configurationOnly: boolean) => void) {
  const [form, setForm] = useState<ConfigurationForm | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const alive = useRef(true), pending = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; pending.current?.abort() }
  }, [])
  const setDialogEl = useCallback((el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }, [])
  function openPool() {
    if (!data || pending.current) return
    setForm(poolSettingsForm(data)); setError(''); setMessage('')
  }
  function openAccount(account: PoolAccount) {
    const latest = data?.accounts.find(item => item.id === account.id)
    if (!data || !latest || latest.removalPending || pending.current) return
    setForm(poolAccountForm(latest, data.revision)); setError(''); setMessage('')
  }
  function close() { if (!pending.current) { setForm(null); setError('') } }
  function onCancel(event: SyntheticEvent<HTMLDialogElement>) { event.preventDefault(); close() }
  function change(key: 'name' | 'enabled' | 'priority' | 'concurrency' | 'prepareConcurrency' | 'standard' | 'fast', value: string | boolean) {
    if (pending.current) return
    setError(''); setForm(previous => previous ? { ...previous, [key]: value } : previous)
  }
  function toggleModel(model: PoolModel, checked: boolean) {
    if (pending.current) return
    setError(''); setForm(previous => previous?.kind === 'account' ? { ...previous, models: checked ? [...new Set([...previous.models, model])] : previous.models.filter(item => item !== model) } : previous)
  }
  async function mutate(action: (signal: AbortSignal) => Promise<BrowserPool>, success: string, reloadDraft = false) {
    if (pending.current) return
    const controller = new AbortController(); pending.current = controller
    setBusy(true); setError(''); setMessage('')
    try {
      const value = await action(controller.signal)
      if (!alive.current || controller.signal.aborted) return
      onChanged(value, !reloadDraft)
      if (reloadDraft) {
        if (form?.kind === 'pool') setForm(poolSettingsForm(value))
        else if (form?.kind === 'account') {
          const account = value.accounts.find(item => item.id === form.id)
          if (!account || account.removalPending) { setError('账号已移除或正在删除，请关闭设置'); return }
          setForm(poolAccountForm(account, value.revision))
        }
      } else setForm(null)
      setMessage(success)
    } catch (reason) {
      if (alive.current && !controller.signal.aborted) setError(reason instanceof Error ? reason.message : '设置保存失败，请重试')
    } finally { pending.current = null; if (alive.current) setBusy(false) }
  }
  function save() {
    if (!form || !data || pending.current) return
    const issue = configurationIssue(form, form.kind === 'account' ? data.accounts.find(item => item.id === form.id) : undefined)
    if (issue) { setError(issue); return }
    if (form.revision !== data.revision) { setError('账号池配置已变化，请读取最新设置后重新修改。当前输入已保留。'); return }
    return form.kind === 'pool'
      ? mutate(signal => saveBrowserPool(poolSettingsPayload(form), signal), '账号池设置已保存，新任务使用新价格。')
      : mutate(signal => savePoolAccount(form.id, poolAccountPayload(form), signal), '账号设置已保存。')
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void save() }
  function toggleAccount(account: PoolAccount) {
    if (!data || pending.current) return
    const latest = data.accounts.find(item => item.id === account.id), enabled = !account.enabled
    if (!latest || latest.removalPending) { setError('账号已移除或正在删除，请刷新列表'); return }
    if (latest.enabled === enabled) return
    const issue = enabled ? accountEnableIssue(latest) : ''
    if (issue) { setError(issue); return }
    const payload = poolAccountPayload({ ...poolAccountForm(latest, data.revision), enabled })
    return mutate(signal => savePoolAccount(latest.id, payload, signal), `账号“${latest.name}”已${enabled ? '启用' : '停用'}。`)
  }
  const account = form?.kind === 'account' ? data?.accounts.find(item => item.id === form.id) : undefined
  return {
    form, busy, error, message, models: poolModels, openPool, openAccount, close, onCancel, setDialogEl, change, toggleModel, onSubmit, toggleAccount,
    account, enableIssue: accountEnableIssue(account), queued: data?.queued ?? 0, active: data?.active ?? 0,
    ready: !!data,
    reloadDraft: () => mutate(signal => fetchBrowserPool(signal), '已读取最新设置，请核对后保存。', true),
    resume: (account: PoolAccount) => mutate(signal => resumePoolAccount(account.id, signal), `账号“${account.name}”已恢复调度；每日已提交次数保持不变。`),
  }
}
export type PoolConfigurationUI = Omit<ReturnType<typeof usePoolConfiguration>, 'setDialogEl'>

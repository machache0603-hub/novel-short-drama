import { useCallback, useEffect, useRef, useState } from 'react'
import { createPoolPairing, fetchBrowserPool, removePoolAccount, resumePoolAccount, saveBrowserPool, savePoolAccount } from '../../../../../api/browserPool'
import type { BrowserPool, PoolAccount, PoolModel, PoolPairing } from '../../../../../api/browserPool'

const models: { id: PoolModel; label: string }[] = [{ id: 'seedance-2.0', label: 'Seedance 2.0' }, { id: 'seedance-2.0-fast', label: 'Seedance 2.0 Fast' }]
const reasons: Record<string, string> = { quota_exhausted: '网页额度不足，次日重新核验', login: '需要登录', verification: '需要完成网页验证', model_access: '账号缺少型号权限' }
type SettingsForm = { enabled: boolean; concurrency: string; standard: string; fast: string; revision: number }
type AccountForm = { id: string; name: string; enabled: boolean; dailyLimit: string; priority: string; models: PoolModel[]; revision: number }
const emptyForm: SettingsForm = { enabled: false, concurrency: '1', standard: '', fast: '', revision: 0 }
function settingsForm(value: BrowserPool): SettingsForm { return { enabled: value.enabled, concurrency: String(value.concurrency), standard: value.prices['seedance-2.0'] ?? '', fast: value.prices['seedance-2.0-fast'] ?? '', revision: value.revision } }
function failure(error: unknown) { return error instanceof Error ? error.message : '操作失败，请重试' }
function localTime(value?: string) { return value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚未连接' }

export function useDoubaoPool() {
  const [data, setData] = useState<BrowserPool | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState<AccountForm | null>(null)
  const [pairing, setPairing] = useState<PoolPairing | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [message, setMessage] = useState('')
  const dirty = useRef(false)
  const pending = useRef<AbortController | null>(null)
  const alive = useRef(true)
  const epoch = useRef(0)
  useEffect(() => {
    alive.current = true
    let poll: AbortController | null = null
    const load = () => {
      if (poll || pending.current || document.hidden) return
      poll = new AbortController()
      const requestEpoch = epoch.current
      fetchBrowserPool(poll.signal).then(value => {
        if (!alive.current || pending.current || requestEpoch !== epoch.current) return
        setData(value)
        if (!dirty.current) setForm(settingsForm(value))
        setLoadError('')
      }).catch(e => { if (alive.current && requestEpoch === epoch.current && !poll?.signal.aborted) setLoadError(failure(e)) }).finally(() => { if (alive.current) setLoading(false); poll = null })
    }
    load()
    const timer = window.setInterval(load, 10000)
    return () => { alive.current = false; poll?.abort(); pending.current?.abort(); window.clearInterval(timer) }
  }, [])
  async function mutate(action: (signal: AbortSignal) => Promise<BrowserPool>, success: string, resetSettings = false) {
    if (pending.current) return
    epoch.current++
    const controller = new AbortController(); pending.current = controller
    setBusy(true); setError(''); setMessage('')
    try {
      const value = await action(controller.signal)
      if (!alive.current) return
      setData(value); setLoadError(''); setEditing(null); setMessage(success)
      if (resetSettings || !dirty.current) { setForm(settingsForm(value)); dirty.current = false }
      else setForm(previous => ({ ...previous, revision: value.revision }))
    } catch (e) { if (alive.current && !controller.signal.aborted) setError(failure(e)) }
    finally { pending.current = null; if (alive.current) { setBusy(false); setLoading(false) } }
  }
  function changeSettings(key: keyof Omit<SettingsForm, 'revision'>, value: string | boolean) {
    dirty.current = true; setMessage(''); setForm(previous => ({ ...previous, [key]: value }))
  }
  function edit(account: PoolAccount) {
    if (!data) return
    setEditing({ id: account.id, name: account.name, enabled: account.enabled, dailyLimit: String(account.dailyLimit), priority: String(account.priority), models: account.models, revision: data.revision })
    setMessage(''); setError('')
  }
  function changeAccount(key: 'name' | 'enabled' | 'dailyLimit' | 'priority', value: string | boolean) { setEditing(previous => previous ? { ...previous, [key]: value } : previous) }
  function toggleModel(model: PoolModel, checked: boolean) { setEditing(previous => previous ? { ...previous, models: checked ? [...new Set([...previous.models, model])] : previous.models.filter(item => item !== model) } : previous) }
  function saveSettings() {
    return mutate(signal => saveBrowserPool({ enabled: form.enabled, concurrency: Number(form.concurrency), revision: form.revision, prices: { 'seedance-2.0': form.standard.trim(), 'seedance-2.0-fast': form.fast.trim() } }, signal), '账号池设置已保存，新任务使用新价格。', true)
  }
  function saveAccount() {
    if (!editing) return
    const { id, ...value } = editing
    return mutate(signal => savePoolAccount(id, { ...value, dailyLimit: Number(value.dailyLimit), priority: Number(value.priority) }, signal), '账号设置已保存。')
  }
  async function pair() {
    if (pending.current) return
    epoch.current++
    const controller = new AbortController(); pending.current = controller
    setBusy(true); setError(''); setMessage('')
    try { const value = await createPoolPairing(controller.signal); if (alive.current) setPairing(value) }
    catch (e) { if (alive.current && !controller.signal.aborted) setError(failure(e)) }
    finally { pending.current = null; if (alive.current) setBusy(false) }
  }
  const connection = pairing ? `${window.location.origin}\n${pairing.code}` : ''
  async function copyPairing() {
    try { await navigator.clipboard.writeText(connection); setMessage('已复制连接信息，请粘贴到该账号所在浏览器的扩展。') }
    catch { setError('复制失败，请手动复制连接信息。') }
  }
  const setAccountEditorEl = useCallback((el: HTMLElement | null) => { el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true }) }, [])
  return {
    data, form, editing, loading, busy, error: error || loadError, message, models, pairing, connection,
    accounts: (data?.accounts ?? []).map(account => ({ ...account, reason: reasons[account.blockedReason ?? ''] ?? '', lastSeenLabel: localTime(account.lastSeen), modelLabel: account.models.map(model => models.find(item => item.id === model)?.label ?? model).join(' / ') })),
    changeSettings, edit, changeAccount, toggleModel, saveSettings, saveAccount, pair, copyPairing, setAccountEditorEl,
    closeEdit: () => setEditing(null), reload: () => mutate(signal => fetchBrowserPool(signal), '已重新加载。', true),
    refresh: () => { void mutate(signal => fetchBrowserPool(signal), '') },
    resume: (id: string) => mutate(signal => resumePoolAccount(id, signal), '已恢复调度；每日已提交次数保持不变。'),
    remove: (id: string) => mutate(signal => removePoolAccount(id, signal), '已移除账号连接。'),
  }
}

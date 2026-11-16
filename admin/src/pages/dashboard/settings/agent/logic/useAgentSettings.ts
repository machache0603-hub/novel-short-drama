import { useEffect, useRef, useState } from 'react'
import { getAgentSettings, saveAgentSettings, type AgentSettings, type AgentSettingsOptions } from '../../../../../api/agent'
function amount(value: string) { if (!/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(value)) return null; const micros = Math.round(Number(value) * 1000000); return Number.isSafeInteger(micros) && micros > 0 && micros <= 100000000 ? micros : null }
export function useAgentSettings() {
  const [data, setData] = useState<AgentSettingsOptions | null>(null), [form, setForm] = useState<AgentSettings | null>(null), [limit, setLimit] = useState('')
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController(); pending.current = controller
    void getAgentSettings(controller.signal).then(value => { if (!controller.signal.aborted) { setData(value); setForm(value.settings); setLimit(String(value.settings.costLimitMicros / 1000000)) } }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '读取失败') }).finally(() => { if (!controller.signal.aborted) { pending.current = null; setLoading(false) } })
    return () => pending.current?.abort()
  }, [])
  async function reload() {
    if (pending.current) return; const controller = new AbortController(); pending.current = controller; setLoading(true); setError(''); setMessage('')
    try { const value = await getAgentSettings(controller.signal); if (!controller.signal.aborted) { setData(value); setForm(value.settings); setLimit(String(value.settings.costLimitMicros / 1000000)) } } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '读取失败') } finally { if (!controller.signal.aborted) { pending.current = null; setLoading(false) } }
  }
  function skill(id: string, checked: boolean) { setForm(value => value ? { ...value, enabledSkills: checked ? [...value.enabledSkills, id] : value.enabledSkills.filter(item => item !== id) } : null); setMessage('') }
  function model(ref: string, checked: boolean) { setForm(value => value ? { ...value, models: checked ? [...value.models, ref] : value.models.filter(item => item !== ref), defaultModel: !checked && value.defaultModel === ref ? '' : value.defaultModel } : null); setMessage('') }
  function unrestricted() { setForm(value => value ? { ...value, models: [] } : null); setMessage('') }
  function defaultModel(ref: string) { setForm(value => value ? { ...value, defaultModel: ref } : null); setMessage('') }
  async function save() {
    if (!form || pending.current) return; const micros = amount(limit); if (micros === null) { setError('费用上限须大于0且不超过100元，最多6位小数'); return }
    const controller = new AbortController(); pending.current = controller; setSaving(true); setError(''); setMessage('')
    try { const saved = await saveAgentSettings({ ...form, costLimitMicros: micros }, controller.signal); if (!controller.signal.aborted) { setForm(saved); setData(value => value ? { ...value, settings: saved } : null); setMessage('智能助手设置已保存，新一轮对话将使用此配置') } } catch (reason) { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '保存失败') } finally { if (!controller.signal.aborted) { pending.current = null; setSaving(false) } }
  }
  const enabled = form?.models ?? [], options = data?.catalog.models.map(item => ({ ...item, checked: enabled.includes(item.ref), label: `${item.name}${item.capabilities.tools ? '' : ' · 仅问答'}${item.source === 'user' ? ' · 自建' : ` · 输入 ¥${item.inputPrice || '未定价'}/M · 输出 ¥${item.outputPrice || '未定价'}/M`}` })) ?? []
  return { data, form, limit, setLimit, loading, saving, error, message, skill, model, unrestricted, defaultModel, reload, save, options, defaults: options.filter(item => !enabled.length || item.checked), disabled: loading || saving || !form, dirty: !!form && !!data && (JSON.stringify(form) !== JSON.stringify(data.settings) || amount(limit) !== data.settings.costLimitMicros) }
}

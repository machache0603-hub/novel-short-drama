import { useEffect, useState } from 'react'
import { fetchMailSettings, saveMailSettings } from '../../../../api/mailSettings'
import type { MailForm, MailSettings } from '../../../../api/mailSettings'

const empty: MailForm = { enabled: false, host: '', port: '465', user: '', fromName: '漫剧造梦场', password: '' }
function toForm(s: MailSettings): MailForm {
  return { enabled: s.enabled, host: s.host, port: s.port || '465', user: s.user, fromName: s.fromName || '漫剧造梦场', password: '' }
}
function errorText(e: unknown) { return e instanceof Error ? e.message : '邮件配置操作失败' }
export function useMailSettings() {
  const [form, setForm] = useState(empty)
  const [saved, setSaved] = useState<MailSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    let alive = true
    fetchMailSettings().then(s => { if (alive) { setSaved(s); setForm(toForm(s)) } })
      .catch(e => { if (alive) setError(errorText(e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])
  function change<K extends keyof MailForm>(key: K, value: MailForm[K]) {
    setForm(prev => ({ ...prev, [key]: value })); setError(''); setMessage('')
  }
  async function reload() {
    setLoading(true); setError('')
    try { const s = await fetchMailSettings(); setSaved(s); setForm(toForm(s)) }
    catch (e) { setError(errorText(e)) }
    finally { setLoading(false) }
  }
  async function save() {
    if (saving || !saved) return
    setSaving(true); setError(''); setMessage('')
    try {
      const s = await saveMailSettings(form)
      setSaved(s); setForm(toForm(s))
      setMessage(s.enabled ? '邮件配置已保存并立即生效，可前往注册页发送验证码验证。' : '已关闭邮件发送。')
    } catch (e) { setError(errorText(e)) }
    finally { setSaving(false) }
  }
  return { form, saved, loading, saving, error, message, change, save, reload, disabled: loading || saving || !saved }
}

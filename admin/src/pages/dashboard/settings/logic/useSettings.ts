import { useEffect, useState } from 'react'
import { fetchRegistrationSettings, updateRegistrationSettings } from '../../../../api/admin'
import type { RegistrationSettings } from '../../../../api/admin'

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

export function useSettings() {
  const [saved, setSaved] = useState<RegistrationSettings | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let alive = true
    fetchRegistrationSettings()
      .then((settings) => {
        if (!alive) return
        setSaved(settings)
        setEnabled(settings.inviteEnabled)
      })
      .catch((reason: unknown) => { if (alive) setError(messageOf(reason)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [])

  async function reload() {
    setLoading(true)
    setError('')
    try {
      const settings = await fetchRegistrationSettings()
      setSaved(settings)
      setEnabled(settings.inviteEnabled)
      setInviteCode('')
      setMessage('')
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setLoading(false)
    }
  }

  function changeCode(value: string) {
    setInviteCode(value)
    setError('')
    setMessage('')
  }

  function generateCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(12))
    changeCode(Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''))
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(inviteCode.trim())
      setMessage('邀请码已复制；新邀请码保存后生效')
    } catch {
      setError('复制失败，请选中邀请码手动复制')
    }
  }

  async function save() {
    if (!saved || saving) return
    const code = inviteCode.trim()
    if ((code && !/^[A-Za-z0-9_-]{8,64}$/.test(code)) || (enabled && !saved.hasInviteCode && !code)) {
      setError('请设置 8–64 位邀请码，仅支持字母、数字、短横线和下划线')
      return
    }
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const settings = await updateRegistrationSettings(enabled, code)
      setSaved(settings)
      setEnabled(settings.inviteEnabled)
      setInviteCode('')
      setMessage(settings.inviteEnabled ? '设置已保存，邀请码注册已开启' : '设置已保存，邀请码注册已关闭')
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setSaving(false)
    }
  }

  return {
    saved, enabled, inviteCode, loading, saving, error, message,
    disabled: loading || saving || saved === null,
    copyDisabled: !inviteCode.trim(),
    changeCode, generateCode,
    changeEnabled: (value: boolean) => { setEnabled(value); setError(''); setMessage('') },
    reload: () => void reload(),
    copyCode: () => void copyCode(),
    save: () => void save(),
  }
}

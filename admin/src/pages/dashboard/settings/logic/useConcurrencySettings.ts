import { useEffect, useRef, useState } from 'react'
import { fetchWorkflowConcurrency, saveWorkflowConcurrency } from '../../../../api/workflowConcurrency'
import type { WorkflowConcurrencySettings } from '../../../../api/workflowConcurrency'

type ConcurrencyForm = { perUser: string; perProvider: string }

function toForm(value: WorkflowConcurrencySettings): ConcurrencyForm {
  return { perUser: String(value.perUser), perProvider: String(value.perProvider) }
}

function validLimit(value: string) {
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 64
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : '并发设置操作失败，请重试'
}

export function useConcurrencySettings() {
  const [saved, setSaved] = useState<WorkflowConcurrencySettings | null>(null)
  const [form, setForm] = useState<ConcurrencyForm>({ perUser: '', perProvider: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const pending = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    pending.current = controller
    fetchWorkflowConcurrency(controller.signal)
      .then(value => {
        if (controller.signal.aborted) return
        setSaved(value)
        setForm(toForm(value))
      })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)) })
      .finally(() => {
        if (controller.signal.aborted) return
        pending.current = null
        setLoading(false)
      })
    return () => { pending.current?.abort() }
  }, [])

  function change(key: keyof ConcurrencyForm, value: string) {
    setForm(previous => ({ ...previous, [key]: value }))
    setError('')
    setMessage('')
  }

  async function reload() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError('')
    setMessage('')
    try {
      const value = await fetchWorkflowConcurrency(controller.signal)
      if (controller.signal.aborted) return
      setSaved(value)
      setForm(toForm(value))
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorText(reason))
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setLoading(false)
      }
    }
  }

  async function save() {
    if (pending.current || !saved) return
    setMessage('')
    if (!validLimit(form.perUser) || !validLimit(form.perProvider)) {
      setError('两项并发上限都必须为 1–64 的整数。')
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setSaving(true)
    setError('')
    try {
      const value = await saveWorkflowConcurrency({
        perUser: Number(form.perUser), perProvider: Number(form.perProvider), revision: saved.revision,
      }, controller.signal)
      if (controller.signal.aborted) return
      setSaved(value)
      setForm(toForm(value))
      setMessage('并发设置已保存并立即生效。')
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorText(reason))
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setSaving(false)
      }
    }
  }

  const disabled = loading || saving || !saved
  const dirty = saved !== null && (form.perUser !== String(saved.perUser) || form.perProvider !== String(saved.perProvider))
  return { saved, form, loading, saving, error, message, disabled, dirty, change, reload, save }
}

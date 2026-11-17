import { useCallback, useEffect, useRef, useState } from 'react'
import { getBillingPrice, previewBillingPrice, publishBillingPrice, saveBillingDraft } from '../../../api/billing'
import { errorMessage } from '../../../api/http'
import type { BillingResult, ChargePolicy, PriceRow } from '../../../types/billing'
import { availableModes, formFromVersion, policyLabel, versionFromForm, type PriceForm, type PriceMode, type RateGroup } from './priceEditor'

/** 服务商接入与统一工作台共用的价格草稿、试算和不可变发布流程。 */
export function usePriceEditor(onSaved?: (row: PriceRow) => void) {
  const [selected, setSelected] = useState<PriceRow | null>(null), [form, setForm] = useState<PriceForm | null>(null)
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const [preview, setPreview] = useState<BillingResult | null>(null), [confirmPublish, setConfirmPublish] = useState(false)
  const [quantities, setQuantities] = useState<Record<string, string>>({ invocation_count: '1', input_tokens_total: '1000', output_tokens_total: '1000', requested_duration_ms: '5000', output_duration_ms: '5000', provider_billed_duration_ms: '5000' })
  const [specification, setSpecificationState] = useState<Record<string, string>>({}), [reserve, setReserveState] = useState(false)
  const alive = useRef(true), generation = useRef(0)
  useEffect(() => { alive.current = true; generation.current++; return () => { alive.current = false } }, [])
  const choose = useCallback((row: PriceRow) => {
    try {
      const next = formFromVersion(row.offering, row.draft ?? row.published ?? row.offering.legacy)
      generation.current++; setForm(next); setSelected(row); setSpecificationState(Object.fromEntries(Object.entries(row.offering.domains ?? {}).map(([field, values]) => [field, values[0] ?? ''])))
      setPreview(null); setDirty(false); setError(''); setMessage(''); setConfirmPublish(false)
    } catch (e) { setError(errorMessage(e)) }
  }, [])
  function changed(next: PriceForm) { generation.current++; setForm(next); setDirty(true); setPreview(null); setError(''); setMessage('') }
  function changeMode(mode: string) { if (form && selected && availableModes(selected.offering).some(m => m.value === mode)) changed({ ...form, mode: mode as PriceMode }) }
  function changeDuration(durationMetric: string) { if (form) changed({ ...form, durationMetric }) }
  function changeRate(id: string, key: keyof Omit<RateGroup, 'id' | 'spec'>, value: string) { if (form) changed({ ...form, groups: form.groups.map(g => g.id === id ? { ...g, [key]: value } : g) }) }
  function changePolicy(key: keyof ChargePolicy, value: string) { if (form) changed({ ...form, base: { ...form.base, policy: { ...form.base.policy, [key]: value } } }) }
  function setReserve(value: boolean) { generation.current++; setReserveState(value); setPreview(null) }
  function setQuantity(metric: string, value: string) { generation.current++; setQuantities(q => ({ ...q, [metric]: value })); setPreview(null) }
  function setSpecification(key: string, value: string) { generation.current++; setSpecificationState(s => ({ ...s, [key]: value })); setPreview(null) }
  function close() { if (!busy) { generation.current++; setSelected(null); setForm(null); setPreview(null); setError(''); setConfirmPublish(false) } }
  function replace(row: PriceRow) { setSelected(row); onSaved?.(row) }
  async function save() {
    if (!selected || !form || busy) return
    setError('')
    try {
      const draft = versionFromForm(form)
      setBusy(true)
      const row = await saveBillingDraft(selected.offering.subject, selected.revision, draft)
      if (!alive.current) return
      replace(row); setForm(formFromVersion(row.offering, row.draft)); setDirty(false); setPreview(null); setMessage('草稿已保存，尚未改变新任务售价。请试算后发布。')
    } catch (e) { if (alive.current) setError(`${errorMessage(e)}。当前草稿已保留；如为版本冲突，可读取最新版本后重新保存。`) }
    finally { if (alive.current) setBusy(false) }
  }
  async function rebase() {
    if (!selected || busy) return
    setBusy(true); setError('')
    try { const row = await getBillingPrice(selected.offering.subject); if (alive.current) { replace(row); setMessage('已读取最新 revision，保留当前表单。请核对并重新保存草稿。'); setDirty(true); setPreview(null) } }
    catch (e) { if (alive.current) setError(errorMessage(e)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function trial() {
    if (!form || busy) return
    setError('')
    try {
      const version = versionFromForm(form), values: Record<string, number> = {}
      for (const metric of new Set(version.items.map(i => i.metric))) {
        const text = quantities[metric] ?? ''
        if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw new Error('试算数量必须是非负安全整数，时长使用毫秒')
        values[metric] = Number(text)
      }
      const requestGeneration = ++generation.current
      setBusy(true)
      const result = await previewBillingPrice({ version, specification, quantities: values, reserve })
      if (alive.current && requestGeneration === generation.current) setPreview(result)
    } catch (e) { if (alive.current) setError(errorMessage(e)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function publish() {
    if (!selected || busy || dirty || !selected.draft || !preview || preview.status !== 'ready') return
    setBusy(true); setError('')
    try {
      const row = await publishBillingPrice(selected.offering.subject, selected.revision)
      if (alive.current) { replace(row); setForm(formFromVersion(row.offering, row.published)); setDirty(false); setConfirmPublish(false); setMessage('新价格已发布；已受理任务继续使用原快照。'); setPreview(null) }
    } catch (e) { if (alive.current) setError(errorMessage(e)) }
    finally { if (alive.current) setBusy(false) }
  }
  return { selected, form, dirty, busy, error, message, preview, confirmPublish, setConfirmPublish, quantities, specification, reserve, setReserve, setQuantity, setSpecification, choose, close, save, rebase, trial, publish, changeMode, changeDuration, changeRate, changePolicy, policy: form ? policyLabel(form.base) : '', modes: selected ? availableModes(selected.offering) : [] }
}

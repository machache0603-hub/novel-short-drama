import { useEffect, useRef, useState } from 'react'
import { previewPersonalPrice } from '../../../api/billing'
import type { BillingResult } from '../../../types/billing'
import { referenceVersion, type ReferencePriceForm } from './referencePrice'

export function useReferencePrice(value: ReferencePriceForm, onChange: (value: ReferencePriceForm) => void) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [result, setResult] = useState<BillingResult | null>(null)
  const [input, setInput] = useState('1000'), [output, setOutput] = useState('1000'), [count, setCount] = useState('1')
  const generation = useRef(0)
  const lifetime = useRef({ active: true })
  useEffect(() => { const life = lifetime.current; life.active = true; return () => { life.active = false } }, [])
  function change(field: keyof ReferencePriceForm, next: string | boolean) { generation.current++; setResult(null); setError(''); onChange({ ...value, [field]: next, modified: true }) }
  function setQuantity(field: string, next: string) { generation.current++; setResult(null); if (field === 'input') setInput(next); else if (field === 'output') setOutput(next); else setCount(next) }
  async function preview() {
    if (busy) return
    try {
      setError('')
      const version = referenceVersion(value)
      if (!version) return
      const pairs = value.mode === 'per_token' ? [['input_tokens_total', input], ['output_tokens_total', output]] : [['invocation_count', count]]
      if (pairs.some(([, n]) => !/^\d+$/.test(n) || !Number.isSafeInteger(Number(n)))) throw new Error('试算数量必须为非负安全整数')
      const current = ++generation.current
      setBusy(true)
      const next = await previewPersonalPrice({ version, specification: {}, quantities: Object.fromEntries(pairs.map(([metric, n]) => [metric, Number(n)])), reserve: false })
      if (lifetime.current.active && current === generation.current) setResult(next)
    } catch (e) { if (lifetime.current.active) setError(e instanceof Error ? e.message : '参考价试算失败') }
    finally { if (lifetime.current.active) setBusy(false) }
  }
  return { change, preview, error, busy, result, input, output, count, setQuantity }
}

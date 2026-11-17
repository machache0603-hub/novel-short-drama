import type { PriceVersion } from '../../../types/billing'

export interface ReferencePriceForm { enabled: boolean; mode: 'per_request' | 'per_token'; unit: string; input: string; output: string; original?: PriceVersion; modified?: boolean }
function rate(value: string) {
  if (!/^\d{1,10}(?:\.\d{1,6})?$/.test(value.trim())) throw new Error('参考单价需为非负金额，最多 6 位小数')
  const [whole, fraction = ''] = value.trim().split('.'), n = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'))
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('参考单价超出安全范围')
  return Number(n)
}
function rateText(n?: number) { if (n === undefined) return ''; const value = BigInt(n); return `${value / 1000000n}.${String(value % 1000000n).padStart(6, '0')}` }
export function referenceForm(version?: PriceVersion | null): ReferencePriceForm {
  return { enabled: !!version, original: version ?? undefined, mode: version?.items.some(i => i.metric === 'input_tokens_total') ? 'per_token' : 'per_request', unit: rateText(version?.items.find(i => i.metric === 'invocation_count')?.rateMicros), input: rateText(version?.items.find(i => i.metric === 'input_tokens_total')?.rateMicros), output: rateText(version?.items.find(i => i.metric === 'output_tokens_total')?.rateMicros) }
}
export function referenceVersion(form: ReferencePriceForm): PriceVersion | null {
  if (!form.enabled) return null
  if (form.original && !form.modified) return { ...form.original, subject: 'personal:preview', scope: 'personal_reference' }
  const items = form.mode === 'per_request' ? [{ id: 'count', metric: 'invocation_count', basis: 1, rateMicros: rate(form.unit) }] : [{ id: 'input', metric: 'input_tokens_total', basis: 1000000, rateMicros: rate(form.input) }, { id: 'output', metric: 'output_tokens_total', basis: 1000000, rateMicros: rate(form.output) }]
  return { id: '', subject: 'personal:preview', scope: 'personal_reference', kind: 'text', currency: 'CNY', schema: 1, semantics: 'rating-v1', items, policy: { success: 'logical_success', storageFailure: 'charge', auxiliary: 'platform', quantityRounding: 'ceiling', settlementRounding: 'half_up', reservationRounding: 'ceiling' } }
}

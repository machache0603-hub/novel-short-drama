import type { PriceItem, PriceOffering, PriceRow, PriceVersion } from '../../../types/billing'

export type PriceMode = 'per_request' | 'per_second' | 'per_token'
export interface RateGroup { id: string; spec: Record<string, string>; unit: string; input: string; output: string; step: string; minimum: string }
export interface PriceForm { base: PriceVersion; mode: PriceMode; durationMetric: string; groups: RateGroup[] }
export const MODE_OPTIONS: { value: PriceMode; label: string }[] = [{ value: 'per_request', label: '按次 · 元/次' }, { value: 'per_second', label: '按时长 · 元/秒' }, { value: 'per_token', label: '按 Token · 元/百万 Token' }]
export const DURATION_METRICS = [{ value: 'requested_duration_ms', label: '已校验的请求生成时长' }, { value: 'output_duration_ms', label: '实际输出媒体时长' }, { value: 'provider_billed_duration_ms', label: '服务商明确回传的计费时长' }]
export const METRIC_LABELS: Record<string, string> = { invocation_count: '成功逻辑调用次数', requested_duration_ms: '请求生成时长（毫秒）', output_duration_ms: '输出媒体时长（毫秒）', provider_billed_duration_ms: '上游计费时长（毫秒）', input_tokens_total: '输入 Token', output_tokens_total: '输出 Token' }
export const KIND_LABELS: Record<string, string> = { text: '文本', image: '图片', video: '视频', browser_pool: 'DB1 网站账号池' }
export const SCOPE_LABELS: Record<string, string> = { retail: '本站售价', cost: '渠道采购成本', personal_reference: '个人参考价' }
export function compatibilityNotice(row: PriceRow) {
  const state = row.offering.compatibility
  if (state === 'requires_route') return '此型号是渠道配置，请先通过模型分组发布对外模型，再为分组配置本站售价。'
  if (state === 'no_compatible_candidate') return '没有兼容的启用候选，请先修正渠道计量能力。'
  if (row.published) return ''
  if (state === 'legacy_candidates_differ') return '候选旧售价不同，当前保持原收费口径。请明确填写并发布分组统一售价，不会自动取平均、最低或最高价。'
  if (state === 'legacy_candidates') return '尚未发布统一新售价，暂保留旧价目收费口径。'
  return state === 'direct' ? '' : state ?? ''
}
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

/** 只转换用户输入的单价，权威费用及舍入由后端计算。 */
export function yuanMicros(value: string): number {
  if (!/^\d{1,10}(?:\.\d{1,6})?$/.test(value.trim())) throw new Error('单价需为非负金额，最多 6 位小数')
  const [whole, fraction = ''] = value.trim().split('.')
  const amount = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'))
  if (amount > MAX_SAFE) throw new Error('单价超出可安全提交的范围')
  return Number(amount)
}
export function microsYuan(value: number): string {
  if (!Number.isSafeInteger(value)) return '金额超出显示范围'
  const n = BigInt(value), abs = n < 0n ? -n : n
  return `${n < 0n ? '-' : ''}${abs / 1000000n}.${String(abs % 1000000n).padStart(6, '0')}`
}
function quantity(value: string, label: string): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`${label}必须是非负安全整数`)
  return Number(value)
}
function specs(domains?: Record<string, string[]>): Record<string, string>[] {
  let result: Record<string, string>[] = [{}]
  for (const [key, values] of Object.entries(domains ?? {})) {
    if (!values.length) throw new Error(`规格 ${key} 没有可选值`)
    if (result.length * values.length > 100) throw new Error('规格组合超过 100 项，请先缩小对外模型的规格范围')
    result = result.flatMap(spec => values.map(value => ({ ...spec, [key]: value })))
  }
  return result
}
function match(item: PriceItem, spec: Record<string, string>) { return (item.conditions ?? []).every(c => (c.op === 'eq' || c.op === 'in') && c.values.includes(spec[c.field])) }
export function availableModes(offering: PriceOffering) {
  return MODE_OPTIONS.filter(mode => mode.value === 'per_request' ? offering.metrics.includes('invocation_count') : mode.value === 'per_token' ? ['input_tokens_total', 'output_tokens_total'].every(m => offering.metrics.includes(m)) : DURATION_METRICS.some(m => offering.metrics.includes(m.value)))
}
export function newVersion(offering: PriceOffering): PriceVersion {
  return { id: '', subject: offering.subject, scope: offering.scope, kind: offering.kind, currency: 'CNY', schema: 1, semantics: 'rating-v1', items: [], domains: offering.domains, policy: { success: 'logical_success', storageFailure: 'charge', auxiliary: 'platform', quantityRounding: 'ceiling', settlementRounding: 'half_up', reservationRounding: 'ceiling' } }
}
export function formFromVersion(offering: PriceOffering, version?: PriceVersion): PriceForm {
  const base = structuredClone(version ?? newVersion(offering))
  const metrics = new Set(base.items.map(item => item.metric))
  const tokenOnly = [...metrics].every(metric => metric === 'input_tokens_total' || metric === 'output_tokens_total')
  if (base.items.length && !(tokenOnly || metrics.size === 1 && [...metrics].every(metric => metric === 'invocation_count' || DURATION_METRICS.some(m => m.value === metric)))) throw new Error('这是组合计量方案，不能套用单一模板覆盖；请保留原方案并使用受控接口编辑')
  for (const item of base.items) {
    const expectedBasis = item.metric.endsWith('_duration_ms') ? 1000 : item.metric === 'invocation_count' ? 1 : 1000000
    if (item.basis !== expectedBasis) throw new Error('此方案使用自定义计价基数，不能用常规模板覆盖')
  }
  const mode = base.items.some(i => i.metric === 'input_tokens_total' || i.metric === 'output_tokens_total') ? 'per_token' : base.items.some(i => i.metric.endsWith('_duration_ms')) ? 'per_second' : !base.items.length && offering.kind === 'text' && availableModes(offering).some(mode => mode.value === 'per_token') ? 'per_token' : availableModes(offering)[0]?.value ?? 'per_request'
  const durationMetric = base.items.find(i => i.metric.endsWith('_duration_ms'))?.metric ?? DURATION_METRICS.find(m => offering.metrics.includes(m.value))?.value ?? 'requested_duration_ms'
  const groups = specs(base.domains ?? offering.domains).map((spec, index) => {
    const items = base.items.filter(i => match(i, spec)), unit = items.find(i => i.metric === (mode === 'per_second' ? durationMetric : 'invocation_count')), input = items.find(i => i.metric === 'input_tokens_total'), output = items.find(i => i.metric === 'output_tokens_total')
    if (items.filter(i => i.metric === 'invocation_count').length > 1 || items.filter(i => i.metric === durationMetric).length > 1 || items.filter(i => i.metric === 'input_tokens_total').length > 1 || items.filter(i => i.metric === 'output_tokens_total').length > 1) throw new Error('此方案存在同规格同计量项的组合，不能用单一模板覆盖')
    return { id: String(index), spec, unit: unit ? microsYuan(unit.rateMicros) : '', input: input ? microsYuan(input.rateMicros) : '', output: output ? microsYuan(output.rateMicros) : '', step: String((unit ?? input)?.step ?? 1), minimum: String((unit ?? input)?.minimum ?? 0) }
  })
  return { base, mode, durationMetric, groups }
}
export function versionFromForm(form: PriceForm): PriceVersion {
  const items: PriceItem[] = []
  for (const group of form.groups) {
    const step = quantity(group.step, '数量步长'), minimum = quantity(group.minimum, '最小计费量')
    if (step < 1) throw new Error('数量步长至少为 1')
    const conditions = Object.entries(group.spec).map(([field, value]) => ({ field, op: 'in', values: [value] }))
    const add = (metric: string, basis: number, value: string) => items.push({ id: `${group.id}-${metric}`, metric, basis, rateMicros: yuanMicros(value), step, minimum, ...(conditions.length ? { conditions } : {}) })
    if (form.mode === 'per_token') { add('input_tokens_total', 1000000, group.input); add('output_tokens_total', 1000000, group.output) }
    else add(form.mode === 'per_second' ? form.durationMetric : 'invocation_count', form.mode === 'per_second' ? 1000 : 1, group.unit)
  }
  if (items.length > 64) throw new Error('价格项超过 64 项，请缩小规格范围')
  return { ...form.base, id: '', legacy: false, legacyMode: undefined, createdAt: undefined, publishedAt: undefined, items }
}
export function specLabel(spec: Record<string, string>) { return Object.entries(spec).map(([key, value]) => `${key} = ${value}`).join(' · ') || '全部规格' }
export function policyLabel(version: PriceVersion) { const p = version.policy; return `${p.success === 'logical_success' ? '成功逻辑调用计费（有效工具调用也算成功）' : '保留旧版终态收费规则'}；落盘失败${p.storageFailure === 'refund' ? '退款' : '收费'}；辅助调用${p.auxiliary === 'platform' ? '平台承担' : '用户承担（兼容政策）'}；数量向上取整，合计后四舍五入，预留向上取整` }

import type { ModelPrice, UpstreamPriceReference } from '../api/modelPricing'

const units: Record<string, string> = { per_request: '次', per_second: '秒', per_token: '百万 Token' }

export function priceQuote(mode: string, currency: string | undefined, amount?: string) {
  if (!['CNY', 'USD'].includes(currency ?? '') || !amount?.trim() || !/^\d+(\.\d+)?$/.test(amount.trim())) return ''
  return units[mode] ? `${currency} ${amount.trim()} / ${units[mode]}` : ''
}

export function priceQuoteRows(price?: ModelPrice, currency = 'CNY') {
  if (!price) return []
  if (price.mode === 'per_token') return [
    { label: '输入', value: priceQuote(price.mode, currency, price.inputPrice) },
    { label: '输出', value: priceQuote(price.mode, currency, price.outputPrice) },
  ]
  if (price.mode !== 'per_request' && price.mode !== 'per_second') return []
  if (Object.keys(price.resolutionPrices ?? {}).length) return Object.entries(price.resolutionPrices ?? {})
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([label, amount]) => ({ label, value: priceQuote(price.mode, currency, amount) }))
  return [{ label: '单价', value: priceQuote(price.mode, currency, price.unitPrice) }]
}

export function referenceQuote(reference: UpstreamPriceReference, amount?: string) {
  return reference.status === 'available' ? priceQuote(reference.mode, reference.currency, amount) : ''
}

export function referenceQuoteRows(reference?: UpstreamPriceReference) {
  if (!reference || reference.status !== 'available' || !reference.currency) return []
  return priceQuoteRows(reference, reference.currency)
}

export function referenceSourceLink(value?: string) {
  if (!value) return undefined
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : undefined } catch { return undefined }
}

export function referenceTimeLabel(value?: string) {
  if (!value) return '获取时间：未提供'
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `获取时间：${value}`
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '获取时间：未提供' : `获取时间：${date.toLocaleString('zh-CN', { hour12: false })}`
}

export function referenceIdentity(reference?: UpstreamPriceReference, loading = false) {
  return {
    model: loading ? '正在获取…' : reference?.upstreamModel?.trim() || '未获取上游型号',
    name: loading ? '正在获取…' : reference?.upstreamName?.trim() || '未获取上游名称',
  }
}

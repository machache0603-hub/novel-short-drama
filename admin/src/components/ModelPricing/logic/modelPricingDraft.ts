import type { ModelPrice, ModelPriceRow } from '../../../api/modelPricing'

const pricePattern = /^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$/
const priceRule = '价格须为非负金额，最多 6 位小数，最大 999999.999999。'

export function selectedModelPricingRow(row: ModelPriceRow, candidate?: ModelPrice): ModelPriceRow {
 const mode = candidate && row.billingModes?.includes(candidate.mode) ? candidate.mode : row.mode
 return mode === row.mode ? row : { ...row, mode, resolutions: mode === 'per_token' ? undefined : row.resolutions }
}

// Only the current form's fields are editable. Never copy obsolete resolution
// tiers, another billing mode's fields, or upstream procurement prices.
export function currentModelPrice(row: ModelPriceRow, candidate: ModelPrice | undefined = row.price): ModelPrice {
 row = selectedModelPricingRow(row, candidate)
 const price = candidate?.mode === row.mode ? candidate : undefined
 if (row.mode === 'per_token') return { mode: row.mode, inputPrice: price?.inputPrice ?? '', outputPrice: price?.outputPrice ?? '', ...(row.textOutput ? { maxOutputTokens: price?.maxOutputTokens, outputTokenParameter: price?.outputTokenParameter, supportsTools: price?.supportsTools } : {}) }
 if (row.mode === 'per_request' || row.mode === 'per_second') {
  if (row.resolutions?.length) return {
   mode: row.mode,
   resolutionPrices: Object.fromEntries(row.resolutions.map(resolution => [resolution, price?.resolutionPrices?.[resolution] ?? ''])),
  }
  return { mode: row.mode, unitPrice: price?.unitPrice ?? '' }
 }
 return { mode: row.mode }
}

function priceError(row: ModelPriceRow, price: ModelPrice) {
 const prefix = `模型「${row.model}」`
 if (row.textOutput) {
  if (price.maxOutputTokens !== undefined && (!Number.isInteger(price.maxOutputTokens) || price.maxOutputTokens < 1 || price.maxOutputTokens > 65536)) return `${prefix}最大输出 Token 须为 1–65536 的整数，留空沿用默认值。`
  if (price.outputTokenParameter && !row.textOutput.parameters.includes(price.outputTokenParameter)) return `${prefix}不支持所选的输出上限参数。`
 }
 if (!['per_request', 'per_second', 'per_token'].includes(row.mode)) return `${prefix}请先选择本站计费方式。`
 if (row.resolutions?.length && row.mode !== 'per_token') {
  const missing = row.resolutions.filter(resolution => !price.resolutionPrices?.[resolution]?.trim())
  if (missing.length) return `${prefix}缺少以下分辨率的本站售价：${missing.join('、')}。请逐项填写。`
  const invalid = row.resolutions.filter(resolution => !pricePattern.test(price.resolutionPrices?.[resolution] ?? ''))
  return invalid.length ? `${prefix}以下分辨率的本站售价不合法：${invalid.join('、')}。${priceRule}` : ''
 }
 const fields = row.mode === 'per_token'
  ? [{ label: '输入价格', value: price.inputPrice }, { label: '输出价格', value: price.outputPrice }]
  : [{ label: row.mode === 'per_second' ? '每秒价格' : '每次价格', value: price.unitPrice }]
 const missing = fields.filter(field => !field.value?.trim()).map(field => field.label)
 if (missing.length) return `${prefix}缺少本站${missing.join('、')}，请填写后保存。`
 const invalid = fields.filter(field => !pricePattern.test(field.value ?? '')).map(field => field.label)
 return invalid.length ? `${prefix}的${invalid.join('、')}不合法。${priceRule}` : ''
}

export function modelPriceSubmission(rows: ModelPriceRow[], drafts: Record<string, ModelPrice>) {
 const byModel = new Map(rows.map(row => [row.model, row]))
 const errors: string[] = []
 const entries: [string, ModelPrice][] = []
 for (const [model, draft] of Object.entries(drafts)) {
  const row = byModel.get(model)
  if (!row) { errors.push(`模型「${model}」已不在当前价格列表中，请重新打开价格设置。`); continue }
  const selectedRow = selectedModelPricingRow(row, draft)
  const price = currentModelPrice(selectedRow, draft)
  const error = priceError(selectedRow, price)
  if (error) errors.push(error)
  entries.push([model, price])
 }
 return { prices: Object.fromEntries(entries), error: errors.join('\n') }
}

import type { ModelPrice, ModelPriceRow, UpstreamCatalogModel, UpstreamCatalogOffer } from '../../../api/modelPricing'
import { referenceIdentity, referenceSourceLink, referenceTimeLabel } from '../../../utils/priceReferences'
import { upstreamOfferView } from './upstreamOfferView'
import { selectedModelPricingRow } from './modelPricingDraft'

export interface PriceField {
 key: string
 property: 'unitPrice' | 'inputPrice' | 'outputPrice' | 'resolutionPrice'
 resolution?: string
 label: string
 value: string
}

const modeLabels: Record<string,string> = { per_request: '按次计费', per_second: '按请求时长计费', per_token: '按 Token 计费' }

export function modelPricingView(row: ModelPriceRow, value: ModelPrice, referencesLoading = false, fetchedAt = '', upstream?: UpstreamCatalogModel, fetchError = '') {
 row = selectedModelPricingRow(row, value)
 const billingModes = (row.billingModes ?? []).filter(mode => !!modeLabels[mode]).map(mode => ({ value: mode, label: modeLabels[mode] }))
 const fields: PriceField[]=[]
 if (row.mode==='per_request' || row.mode==='per_second') {
  const unit=row.mode==='per_request'?'次':'秒'
  if (row.resolutions?.length) {
   for (const resolution of row.resolutions) fields.push({key:resolution,property:'resolutionPrice',resolution,label:`${resolution} 每${unit}价格（元）`,value:value.resolutionPrices?.[resolution] ?? ''})
  } else fields.push({key:'unitPrice',property:'unitPrice',label:`本站每${unit}价格（元）`,value:value.unitPrice ?? ''})
 } else if (row.mode==='per_token') fields.push(
  {key:'inputPrice',property:'inputPrice',label:'输入价格（元 / 百万 Token）',value:value.inputPrice ?? ''},
  {key:'outputPrice',property:'outputPrice',label:'输出价格（元 / 百万 Token）',value:value.outputPrice ?? ''},
 )
 const reference=row.upstreamReference
 const offers: UpstreamCatalogOffer[]=upstream?.offers.length ? upstream.offers : reference?.status==='available' ? [{ label: reference.group || '上游参考价', group: reference.group, reference }] : []
 const quotes=referencesLoading?[]:offers.map(upstreamOfferView)
 const modeMismatch=quotes.some(quote=>quote.rows.length>0&&quote.reference.mode!==row.mode)
 return {
  ...row,
  editable:!!modeLabels[row.mode] || billingModes.length > 0,
  modeLabel:modeLabels[row.mode] ?? (billingModes.length ? '请选择本站计费方式' : '计费方式未获取或暂不支持'),
  billingModes,
  billingModeValue: billingModes.some(mode => mode.value === row.mode) ? row.mode : '',
  fields,
  textOutputView: row.textOutput ? {
   tokenValue: value.maxOutputTokens ?? '',
   parameterValue: value.outputTokenParameter ?? '',
   toolsValue: value.supportsTools === undefined ? '' : String(value.supportsTools),
   placeholder: `沿用默认值 ${row.textOutput.defaultMaxTokens}`,
   parameters: row.textOutput.parameters,
  } : undefined,
  sourceLabel:reference?.sourceLabel || '未提供',
  sourceUrl:referenceSourceLink(reference?.sourceUrl),
  updatedLabel:referenceTimeLabel(fetchedAt || reference?.updatedAt),
  upstreamIdentity:referenceIdentity(reference,referencesLoading),
  groupLabel:reference?.group ? `计价分组：${reference.group}${reference.group==='default'?'（默认分组）':''}` : '',
  referenceNote:reference?.note || '',
  removed:reference?.status==='removed',
  currencyNote:reference?.currency==='USD' ? '上游以 USD 报价，未换算人民币。' : '',
  quotes, modeMismatch,
  upstreamRule:upstream?.rule,
  upstreamMessage:fetchError || reference?.note || upstream?.note || '本次未获取到该型号的上游价格。',
 }
}

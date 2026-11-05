import type { ModelPrice, ModelPriceRow } from '../../../../api/modelPricing'
import type { ModelRoute, RouteData, RouteProvider } from '../../../../api/modelRoutes'

export interface RouteModelOption {
  value: string
  label: string
  price: string
  priceTitle: string
}

const decimalPrice = /^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$/

function amount(value?: string): string | undefined {
  if (value === undefined || !decimalPrice.test(value)) return undefined
  const trimmed = value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
  return `¥${trimmed}`
}

export function routeModelPrice(price?: ModelPrice): string {
  if (price?.mode === 'per_token') {
    const input = amount(price.inputPrice), output = amount(price.outputPrice)
    if (input && output) return `输入 ${input}/M\n输出 ${output}/M`
  }
  if ((price?.mode === 'per_second' || price?.mode === 'per_request') && Object.keys(price.resolutionPrices ?? {}).length) {
    const rates = Object.entries(price.resolutionPrices ?? {}).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    if (rates.every(([, value]) => amount(value))) return rates.map(([resolution, value]) => `${resolution} ${amount(value)}/${price.mode === 'per_request' ? '次' : '秒'}`).join('\n')
    return '未设置售价'
  }
  if (price?.mode === 'per_request' || price?.mode === 'per_second') {
    const value = amount(price.unitPrice)
    if (value) return `${value}/${price.mode === 'per_request' ? '次' : '秒'}`
  }
  return '未设置售价'
}

export function routeModelOptions(data: RouteData, form: ModelRoute | null, provider: RouteProvider | undefined, prices: ModelPriceRow[], loading: boolean, failed: boolean): RouteModelOption[] {
  if (!form || !provider) return []
  const supported = new Set(form.kind === 'text' ? data.textModels : form.kind === 'video' ? data.videoModels : data.imageModels)
  const rows = new Map(prices.map(row => [row.model, row.price]))
  return [...new Set(provider.models)].filter(model => supported.has(model)).map(model => {
    const price = loading ? '价格加载中…' : failed ? '价格暂不可用' : routeModelPrice(rows.get(model))
    return { value: model, label: model, price, priceTitle: `该服务商的本站售价（M = 100 万 Token）：${price}` }
  })
}

export function initialRouteProvider(data: RouteData, form: ModelRoute): string {
  const providers = data.providers.filter(provider => provider.kind === form.kind && provider.models.includes(form.model))
  const member = [...form.members].sort((a, b) => a.priority - b.priority).find(item => providers.some(provider => provider.id === item.provider))
  return member?.provider ?? providers[0]?.id ?? ''
}

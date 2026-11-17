import type { ApiModelPrice, ApiModelRequestPrice } from '../../../api/workflow'
import type { PriceDescription } from '../../../types/billing'

const pricePattern = /^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$/

function formatRange(rate?: ApiModelRequestPrice): string | undefined {
  if (!rate || !pricePattern.test(rate.min) || !pricePattern.test(rate.max) || Number(rate.min) > Number(rate.max)) return undefined
  // Preserve micro-yuan precision; strip padding without rounding the amount.
  const trim = (value: string) => value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
  const min = trim(rate.min), max = trim(rate.max)
  return min === max ? `¥${min}` : `¥${min}–${max}`
}

export function modelPriceLabel(price?: ApiModelPrice, legacyRequestPrice?: ApiModelRequestPrice, description?: PriceDescription): string | undefined {
  if (description) return description.label
  const rate = price ?? (legacyRequestPrice && { ...legacyRequestPrice, mode: 'per_request' as const })
  if (rate?.mode === 'per_token') {
    const input = formatRange(rate.input), output = formatRange(rate.output)
    return input && output ? `输入 ${input}/M\n输出 ${output}/M` : undefined
  }
  const unit = rate?.mode === 'per_request' ? '次' : rate?.mode === 'per_second' ? '秒' : undefined
  const amount = rate && formatRange(rate)
  return amount && unit ? `${amount}/${unit}` : undefined
}

export function modelPriceDisplay(price?: ApiModelPrice, legacyRequestPrice?: ApiModelRequestPrice, description?: PriceDescription) {
  const priceLabel = modelPriceLabel(price, legacyRequestPrice, description)
  return {
    priceLabel,
    priceTitle: description ? [description.label, description.detail].filter(Boolean).join('；') : priceLabel ? `本站售价${price?.mode === 'per_token' ? '（M = 100万 Token）' : ''}：${priceLabel}` : undefined,
  }
}

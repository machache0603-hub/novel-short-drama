import type { ApiImageModel } from '../../../api/workflow'
import type { FlowSelectOption } from './flowSelect'
import { modelPriceDisplay } from './modelPriceLabel'

export function imageModelOptions(models: ApiImageModel[], value: string, status: 'loading' | 'ready' | 'error', notice: string, disabled: boolean): FlowSelectOption[] {
  const options: FlowSelectOption[] = [{ value: '', label: notice, disabled: true }, ...models.map(model => ({ value: model.ref, label: model.name, icon: model.icon || '✦', ...modelPriceDisplay(model.price, model.requestPrice, model.priceDescription), disabled: disabled || !model.ready }))]
  if (value && !models.some(model => model.ref === value)) {
    // Keep the saved identity, but never expose provider IDs as a display name.
    const name = /^(?:managed-image:[^:]+:|route-image:)((?:b\/)?gpt-image-2|gemini-3\.1-flash-image-preview(?:-plus)?|gemini-3-pro-image-preview(?:-plus)?|gemini-3\.1-flash-lite-image)$/.exec(value)?.[1] ?? '已选生图模型'
    const message = status === 'error' ? '读取失败' : status === 'ready' ? '不可用，请重选' : ''
    options.push({ value, label: message ? `${name}（${message}）` : name, disabled: true })
  }
  return options
}

import type { ApiModel, ApiWfListItem } from '../../../api/workflow'
import type { VideoParameterOption } from './useVideoParameterSelect'
import { modelPriceDisplay } from './modelPriceLabel'

export interface FlowSelectOption extends VideoParameterOption {
  badge?: string
  icon?: string
  iconUrl?: string
  description?: string
  priceLabel?: string
  priceTitle?: string
  action?: boolean
}

export function taskModelSelectOptions(models: ApiModel[], value: string): FlowSelectOption[] {
  const options: FlowSelectOption[] = models.map((model) => ({ value: model.ref, label: model.name, ...modelPriceDisplay(model.price, model.requestPrice, model.priceDescription) }))
  if (!value) options.unshift({ value: '', label: models.length ? '选择模型…' : '暂无可用模型', disabled: true })
  else if (!models.some((model) => model.ref === value)) {
    options.unshift({ value, label: `${value}（旧配置，请重选）`, description: '该模型已不可用，请选择其他模型', disabled: true })
  }
  return options
}

export function workflowSelectOptions(workflows: ApiWfListItem[]): FlowSelectOption[] {
  return [
    ...workflows.map((workflow) => ({ value: workflow.id, label: workflow.name || '未命名工作流' })),
    { value: '__new__', label: '新建工作流…', action: true },
  ]
}

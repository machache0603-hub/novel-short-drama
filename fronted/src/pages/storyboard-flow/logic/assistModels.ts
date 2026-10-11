import type { ApiModel } from '../../../api/workflow'

// 润色模型独立于任务执行模型，优先沿用本页上次选择。
export function preferredAssistModel(models: ApiModel[], previous: string): string {
  return models.find((model) => model.ref === previous)?.ref
    ?? models.find((model) => model.source === 'platform')?.ref
    ?? models.find((model) => model.source === 'user')?.ref
    ?? models[0]?.ref ?? ''
}

export function assistModelNotice(model?: ApiModel): string {
  if (!model) return '模型不可用，请重新选择或在“管理模型”中添加。'
  if (model.source === 'builtin') return '本地模拟，不会调用真实 AI。'
  if (model.source === 'platform') return '使用系统已配置的模型与密钥，无需在这里填写。'
  return '使用已保存的自定义模型配置，仅用于本次 AI 生成。'
}

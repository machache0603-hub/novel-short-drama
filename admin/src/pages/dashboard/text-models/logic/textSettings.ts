import type { TextModelSettings } from '../../../../api/textProviders'

// 文本服务商的系列 / 协议 / 网关选项与表单换算。协议须按上游实际提供的接口选择，不按域名或型号名称推断；
// 未选择时后端保持原有规则（Anthropic 官方地址走 Messages，其余走 Chat Completions）。
export const FAMILY_OPTIONS = [
  { value: '', label: '沿用默认' },
  { value: 'generic', label: '通用兼容' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
] as const
export const PROTOCOL_OPTIONS = [
  { value: '', label: '沿用默认' },
  { value: 'chat_completions', label: 'Chat Completions' },
  { value: 'responses', label: 'Responses' },
  { value: 'messages', label: 'Anthropic Messages' },
] as const
export const GATEWAY_OPTIONS = [
  { value: '', label: '标准接口' },
  { value: 'newapi', label: 'New API' },
  { value: 'sub2api', label: 'Sub2API' },
] as const
export const TOGGLE_OPTIONS = [{ value: '', label: '默认' }, { value: 'on', label: '开启' }, { value: 'off', label: '关闭' }] as const
export const EFFORT_OPTIONS = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export const THINKING_OPTIONS = ['', 'enabled', 'disabled', 'adaptive', 'between_tools'] as const

export type ToggleValue = '' | 'on' | 'off'
export const toggleOf = (value?: boolean): ToggleValue => value === undefined ? '' : value ? 'on' : 'off'
export const toggleValue = (value: ToggleValue) => value === '' ? undefined : value === 'on'

export function parseModels(text: string) {
  return [...new Set(text.split(/[,，;；\n]+/).map(model => model.trim()).filter(Boolean))]
}

/** 去掉空字段，保持旧配置的“未配置”语义。 */
export function cleanSettings(settings?: TextModelSettings): TextModelSettings {
  const out: TextModelSettings = {}
  if (!settings) return out
  for (const [key, value] of Object.entries(settings)) {
    if (value !== undefined && value !== '' && value !== 0) (out as Record<string, unknown>)[key] = value
  }
  return out
}

export function protocolLabel(value?: string) {
  return PROTOCOL_OPTIONS.find(item => item.value === value)?.label ?? value ?? ''
}

import type { ApiModel, ModelReq, TextModelSettings } from '../../../api/workflow'

// “我的模型”：本人自建的模型连接。一个连接 = 一个 API 地址 + Key + 网关预设，可包含多个模型 ID，
// 每个模型单独选择系列与实际接口协议，并可覆盖能力和思考参数。数据沿用 /api/workflows/models 的用户模型记录
// （每个模型一条，connectionId 归组）；Key 只提交给服务器，界面只显示打码值，不写入浏览器存储。

export type Toggle = '' | 'on' | 'off'
export interface ModelRow {
  id?: string
  model: string
  family: NonNullable<TextModelSettings['family']>
  protocol: NonNullable<TextModelSettings['protocol']>
  tools: Toggle
  vision: Toggle
  effort: string
  thinking: string
  /** 仅 thinking=enabled（旧版 Claude 的固定预算思考）时使用，1024–200000，且须小于输出上限。 */
  thinkingBudget: string
}
export interface Connection { id: string; name: string; base: string; keyMasked: string; gateway: NonNullable<TextModelSettings['gateway']>; models: ApiModel[] }
export interface ConnectionForm { connectionId?: string; name: string; base: string; key: string; keyMasked: string; gateway: NonNullable<TextModelSettings['gateway']>; rows: ModelRow[]; removed: string[] }

export const FAMILY_OPTIONS = [
  { value: 'generic', label: '通用兼容' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
] as const
export const PROTOCOL_OPTIONS = [
  { value: 'chat_completions', label: 'Chat Completions' },
  { value: 'responses', label: 'Responses' },
  { value: 'messages', label: 'Anthropic Messages' },
] as const
export const GATEWAY_OPTIONS = [
  { value: 'standard', label: '标准接口' },
  { value: 'newapi', label: 'New API' },
  { value: 'sub2api', label: 'Sub2API' },
] as const
export const TOGGLE_OPTIONS = [{ value: '', label: '默认' }, { value: 'on', label: '开启' }, { value: 'off', label: '关闭' }] as const
export const EFFORT_OPTIONS = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export const THINKING_OPTIONS = ['', 'enabled', 'disabled', 'adaptive', 'between_tools'] as const

/** 选择系列时预填的协议，只作为建议，用户可改为中转站实际提供的协议。 */
export function suggestedProtocol(family: ModelRow['family']): ModelRow['protocol'] {
  if (family === 'anthropic') return 'messages'
  if (family === 'openai') return 'responses'
  return 'chat_completions'
}

export function familyLabel(value?: string) { return FAMILY_OPTIONS.find(item => item.value === value)?.label ?? '通用兼容' }
export function protocolLabel(value?: string) { return PROTOCOL_OPTIONS.find(item => item.value === value)?.label ?? '按地址默认' }

const toggle = (value?: boolean): Toggle => value === undefined ? '' : value ? 'on' : 'off'
const fromToggle = (value: Toggle) => value === '' ? undefined : value === 'on'

export function groupConnections(models: readonly ApiModel[]): Connection[] {
  const out: Connection[] = []
  for (const model of models) {
    if (model.source !== 'user' || !model.id) continue
    const id = model.connectionId || model.id
    let connection = out.find(item => item.id === id)
    if (!connection) {
      connection = { id, name: model.connectionName || model.name, base: model.base ?? '', keyMasked: model.keyMasked ?? '', gateway: model.settings?.gateway || 'standard', models: [] }
      out.push(connection)
    }
    connection.models.push(model)
  }
  return out
}

export function emptyRow(): ModelRow {
  return { model: '', family: 'generic', protocol: 'chat_completions', tools: '', vision: '', effort: '', thinking: '', thinkingBudget: '' }
}
export function emptyForm(): ConnectionForm {
  return { name: '', base: '', key: '', keyMasked: '', gateway: 'standard', rows: [emptyRow()], removed: [] }
}
export function formFromConnection(c: Connection): ConnectionForm {
  return {
    connectionId: c.id, name: c.name, base: c.base, key: '', keyMasked: c.keyMasked, gateway: c.gateway, removed: [],
    rows: c.models.map(m => ({ id: m.id, model: m.model ?? '', ...effectiveModelSettings(m), tools: toggle(m.settings?.tools), vision: toggle(m.settings?.vision), effort: m.settings?.effort ?? '', thinking: m.settings?.thinking ?? '', thinkingBudget: m.settings?.thinkingBudget ? String(m.settings.thinkingBudget) : '' })),
  }
}

// 旧记录缺少配置时，编辑与展示沿用后端的官方 Anthropic 地址兼容规则。
export function effectiveModelSettings(model: Pick<ApiModel, 'base' | 'settings'>): Pick<ModelRow, 'family' | 'protocol'> {
  let anthropic = false
  try { const host = new URL(model.base ?? '').hostname.toLowerCase(); anthropic = host === 'anthropic.com' || host.endsWith('.anthropic.com') } catch { /* 无效地址由保存校验处理。 */ }
  return { family: model.settings?.family || (anthropic ? 'anthropic' : 'generic'), protocol: model.settings?.protocol || (anthropic ? 'messages' : 'chat_completions') }
}

/** 返回表单错误；空字符串表示可以保存。 */
export function validateForm(form: ConnectionForm): string {
  if (!form.name.trim()) return '请填写连接名称'
  if ([...form.name.trim()].length > 60) return '连接名称最多 60 字'
  if (!/^https:\/\/[^\s/]+/i.test(form.base.trim())) return 'API 地址必须是 https:// 开头的公网地址'
  if (!form.connectionId && !form.key.trim()) return '请填写 API Key'
  if (!form.rows.length) return '请至少填写一个模型 ID'
  const ids = form.rows.map(row => row.model.trim())
  if (ids.some(id => !id)) return '模型 ID 不能为空'
  if (new Set(ids).size !== ids.length) return '同一连接中的模型 ID 不能重复'
  const budget = form.rows.find(row => row.thinking === 'enabled' && !validBudget(row.thinkingBudget))
  if (budget) return `${budget.model.trim()} 选择 enabled 思考时需填写 1024–200000 的思考预算`
  return ''
}

function validBudget(value: string) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1024 && n <= 200000
}

export function rowSettings(row: ModelRow, gateway: ConnectionForm['gateway']): TextModelSettings {
  return { family: row.family, protocol: row.protocol, gateway, tools: fromToggle(row.tools), vision: fromToggle(row.vision), effort: row.effort || undefined, thinking: row.thinking || undefined, ...(row.thinking === 'enabled' ? { thinkingBudget: Number(row.thinkingBudget) } : {}) }
}

export function rowRequest(form: ConnectionForm, row: ModelRow, connectionId: string | undefined, key: string): ModelReq {
  const name = form.name.trim(), model = row.model.trim()
  return { name: `${name} · ${model}`, base: form.base.trim(), model, key, connectionId, connectionName: name, settings: rowSettings(row, form.gateway) }
}

/** 模型菜单里的说明：本人模型由服务器使用本人 Key 调用，不扣本站余额；上游可能按该 Key 计费。 */
export const PERSONAL_HINT = '我的模型使用你自己的 Key，由服务器代为请求；不扣本站余额，但上游可能按你的 Key 计费。'

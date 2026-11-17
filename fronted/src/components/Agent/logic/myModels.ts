import type { ApiModel, ModelReq, TextModelSettings } from '../../../api/workflow'
import { referenceForm, referenceVersion, type ReferencePriceForm } from './referencePrice'

// “我的模型”：本人自建的模型连接。一个连接 = 一个 API 地址 + Key + 网关预设，可包含多个模型 ID，
// 每个模型单独选择系列与实际接口协议，并可覆盖能力和思考参数。数据沿用 /api/workflows/models 的用户模型记录
// （每个模型一条，connectionId 归组）；Key 只提交给服务器，界面只显示打码值，不写入浏览器存储。

export type Toggle = '' | 'on' | 'off'
export interface ModelRow {
  id?: string
  /** 仅界面使用的稳定键（展开设置、列表 key），不提交。 */
  uid: string
  model: string
  family: NonNullable<TextModelSettings['family']>
  protocol: NonNullable<TextModelSettings['protocol']>
  tools: Toggle
  vision: Toggle
  effort: string
  thinking: string
  /** 仅 thinking=enabled（旧版 Claude 的固定预算思考）时使用，1024–200000，且须小于输出上限。 */
  thinkingBudget: string
  reference: ReferencePriceForm
}
export interface Connection { id: string; name: string; base: string; keyMasked: string; gateway: NonNullable<TextModelSettings['gateway']>; models: ApiModel[] }
export interface ConnectionForm { connectionId?: string; provider: string; name: string; base: string; key: string; keyMasked: string; gateway: NonNullable<TextModelSettings['gateway']>; rows: ModelRow[]; removed: string[] }

/** 模型服务商预设：选择后预填官方 API 地址、模型系列与接口协议；地址仍可修改（例如换成中转站）。 */
export interface ProviderPreset { id: string; label: string; mark: string; base: string; family: ModelRow['family']; protocol: ModelRow['protocol']; hint: string }
export const PROVIDERS: readonly ProviderPreset[] = [
  { id: 'openai', label: 'OpenAI', mark: 'AI', base: 'https://api.openai.com/v1', family: 'openai', protocol: 'responses', hint: 'GPT 系列' },
  { id: 'anthropic', label: 'Anthropic', mark: 'A', base: 'https://api.anthropic.com/v1', family: 'anthropic', protocol: 'messages', hint: 'Claude 系列' },
  { id: 'deepseek', label: 'DeepSeek', mark: 'DS', base: 'https://api.deepseek.com/v1', family: 'deepseek', protocol: 'chat_completions', hint: 'DeepSeek 对话与推理' },
  { id: 'kimi', label: 'Kimi', mark: 'K', base: 'https://api.moonshot.cn/v1', family: 'generic', protocol: 'chat_completions', hint: '月之暗面 Moonshot' },
  { id: 'qwen', label: '通义千问', mark: '通', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', family: 'generic', protocol: 'chat_completions', hint: '阿里云百炼兼容模式' },
  { id: 'zhipu', label: '智谱 GLM', mark: '智', base: 'https://open.bigmodel.cn/api/paas/v4', family: 'generic', protocol: 'chat_completions', hint: 'GLM 系列' },
  { id: 'doubao', label: '豆包', mark: '豆', base: 'https://ark.cn-beijing.volces.com/api/v3', family: 'generic', protocol: 'chat_completions', hint: '火山方舟' },
  { id: 'gemini', label: 'Gemini', mark: 'G', base: 'https://generativelanguage.googleapis.com/v1beta/openai', family: 'generic', protocol: 'chat_completions', hint: 'OpenAI 兼容接口' },
  { id: 'openrouter', label: 'OpenRouter', mark: 'OR', base: 'https://openrouter.ai/api/v1', family: 'generic', protocol: 'chat_completions', hint: '多家模型聚合' },
  { id: 'siliconflow', label: '硅基流动', mark: '硅', base: 'https://api.siliconflow.cn/v1', family: 'generic', protocol: 'chat_completions', hint: 'SiliconFlow' },
  { id: 'custom', label: '自定义 / 中转站', mark: '+', base: '', family: 'generic', protocol: 'chat_completions', hint: '填写任意兼容接口地址' },
]
export function providerOf(id: string): ProviderPreset { return PROVIDERS.find(item => item.id === id) ?? PROVIDERS[PROVIDERS.length - 1] }
/** 按地址主机识别服务商（编辑已保存连接时）；识别不到为自定义。 */
export function guessProvider(base: string): string {
  let host = ''
  try { host = new URL(base).hostname.toLowerCase() } catch { return 'custom' }
  return PROVIDERS.find(item => { if (!item.base) return false; try { return new URL(item.base).hostname === host } catch { return false } })?.id ?? 'custom'
}
/** 读取上游目录时使用的协议：已选模型的协议优先，否则服务商默认协议。 */
export function catalogProtocol(form: ConnectionForm): ModelRow['protocol'] { return form.rows[0]?.protocol ?? providerOf(form.provider).protocol }

let uidSeed = 0
const nextUid = () => `row-${Date.now().toString(36)}-${(uidSeed++).toString(36)}`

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

export function emptyRow(model = '', provider = 'custom'): ModelRow {
  const preset = providerOf(provider)
  return { uid: nextUid(), model, family: preset.family, protocol: preset.protocol, tools: '', vision: '', effort: '', thinking: '', thinkingBudget: '', reference: referenceForm() }
}
/** 新连接先选服务商，再填地址与 Key、获取并勾选模型；手动添加的模型 ID 也会成为一行。 */
export function emptyForm(): ConnectionForm {
  return { provider: '', name: '', base: '', key: '', keyMasked: '', gateway: 'standard', rows: [], removed: [] }
}
/** 选择服务商：预填地址；名称为空或仍是上一个服务商名称时改为新服务商名称。已选模型保持不变。 */
export function applyProvider(form: ConnectionForm, id: string): ConnectionForm {
  const next = providerOf(id), previous = form.provider ? providerOf(form.provider) : null
  const name = !form.name.trim() || form.name === previous?.label ? (next.id === 'custom' ? '' : next.label) : form.name
  return { ...form, provider: next.id, name, base: next.base || (previous?.base === form.base ? '' : form.base) }
}
export function formFromConnection(c: Connection): ConnectionForm {
  return {
    connectionId: c.id, provider: guessProvider(c.base), name: c.name, base: c.base, key: '', keyMasked: c.keyMasked, gateway: c.gateway, removed: [],
    rows: c.models.map(m => ({ id: m.id, uid: m.id || nextUid(), model: m.model ?? '', ...effectiveModelSettings(m), tools: toggle(m.settings?.tools), vision: toggle(m.settings?.vision), effort: m.settings?.effort ?? '', thinking: m.settings?.thinking ?? '', thinkingBudget: m.settings?.thinkingBudget ? String(m.settings.thinkingBudget) : '', reference: referenceForm(m.referencePrice) })),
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
  if (!form.rows.length) return '请至少选择或添加一个模型'
  const ids = form.rows.map(row => row.model.trim())
  if (ids.some(id => !id)) return '模型 ID 不能为空'
  if (new Set(ids).size !== ids.length) return '同一连接中的模型 ID 不能重复'
  const budget = form.rows.find(row => row.thinking === 'enabled' && !validBudget(row.thinkingBudget))
  if (budget) return `${budget.model.trim()} 选择 enabled 思考时需填写 1024–200000 的思考预算`
  try { for (const row of form.rows) referenceVersion(row.reference) } catch (e) { return e instanceof Error ? e.message : '个人参考价无效' }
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
  return { name: `${name} · ${model}`, base: form.base.trim(), model, key, connectionId, connectionName: name, settings: rowSettings(row, form.gateway), ...(row.reference.enabled || row.reference.modified || row.reference.original ? { referencePrice: referenceVersion(row.reference) } : {}) }
}

/** 模型菜单里的说明：本人模型由服务器使用本人 Key 调用，不扣本站余额；上游可能按该 Key 计费。 */
export const PERSONAL_HINT = '我的模型使用你自己的 Key，由服务器代为请求；不扣本站余额，但上游可能按你的 Key 计费。'

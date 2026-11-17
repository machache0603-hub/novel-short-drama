import type { ProviderCatalogModel, TextProviderForm } from '../../../../api/textProviders'
import type { ModelRoute } from '../../../../api/modelRoutes'

export const CONNECTION_PRESETS = [
  { id: 'openai', label: 'OpenAI 系列', detail: 'Astra、Sol 等对话模型', base: 'https://api.openai.com/v1', protocol: 'responses', family: 'openai' },
  { id: 'anthropic', label: 'Anthropic 系列', detail: 'Sonnet、Opus 等 Claude 模型', base: 'https://api.anthropic.com/v1', protocol: 'messages', family: 'anthropic' },
  { id: 'deepseek', label: 'DeepSeek 系列', detail: 'DeepSeek 对话与思考模型', base: 'https://api.deepseek.com/v1', protocol: 'chat_completions', family: 'deepseek' },
  { id: 'generic', label: '其他 / 兼容接口', detail: '按上游实际协议接入', base: '', protocol: 'chat_completions', family: 'generic' },
] as const

export function emptyConnection(): TextProviderForm {
  return { name: 'OpenAI', base: 'https://api.openai.com/v1', key: '', models: [], settings: { family: 'openai', protocol: 'responses' }, modelSettings: {} }
}

export function availableConnectionName(name: string, existing: string[]) {
  const used = new Set(existing.map(value => value.toLocaleLowerCase()))
  if (!used.has(name.toLocaleLowerCase())) return name
  let suffix = 2
  while (used.has(`${name} ${suffix}`.toLocaleLowerCase())) suffix++
  return `${name} ${suffix}`
}

/** 系列预设只填默认项；切换系列保留已填写的中转地址、Key 与独立执行设置。 */
export function applyConnectionPreset(form: TextProviderForm, id: string, existingNames: string[] = []): TextProviderForm {
  const preset = CONNECTION_PRESETS.find(p => p.id === id)
  if (!preset) return form
  const knownBases = CONNECTION_PRESETS.map(p => p.base as string)
  const defaultName = !form.name || CONNECTION_PRESETS.some(p => { const stem = p.label.replace(' 系列', ''); return form.name === stem || form.name.startsWith(stem + ' ') && /^\d+$/.test(form.name.slice(stem.length + 1)) })
  return { ...form, name: defaultName ? availableConnectionName(preset.label.replace(' 系列', ''), existingNames) : form.name, base: !form.base || knownBases.includes(form.base) ? preset.base : form.base, settings: { ...form.settings, family: preset.family, protocol: preset.protocol } }
}

export function catalogRows(models: ProviderCatalogModel[], selected: string[], search: string) {
  const rows = new Map(models.map(model => [model.id, model]))
  for (const id of selected) if (!rows.has(id)) rows.set(id, { id })
  const needle = search.trim().toLocaleLowerCase()
  return [...rows.values()].filter(model => !needle || `${model.id} ${model.name ?? ''}`.toLocaleLowerCase().includes(needle)).sort((a, b) => a.id.localeCompare(b.id))
}

/** 只为尚无对外身份的型号建立单候选分组；已有型号绝不自动追加渠道或改价。 */
export function newModelRoute(model: string, provider: string): ModelRoute {
  return { id: '', name: model.slice(0, 100), kind: 'text', model, threshold: 5, enabled: true, revision: 0, icon: '✺', members: [{ provider, priority: 1, failures: 0, blocked: false }] }
}

export function joinModelRoute(route: ModelRoute, provider: string): ModelRoute {
  if (route.members.some(member => member.provider === provider)) return route
  const priority = Math.max(...route.members.map(member => member.priority), 0) + 1
  if (priority > 9999 || route.members.length >= 32) throw new Error('已有分组的渠道数量或优先级已达上限，请到模型分组调整')
  return { ...route, members: [...route.members, { provider, priority, failures: 0, blocked: false }] }
}

export function effectiveCatalogProtocol(form: TextProviderForm) {
  if (form.settings.protocol) return form.settings.protocol
  try { return new URL(form.base).hostname === 'api.anthropic.com' ? 'messages' : 'chat_completions' } catch { return 'chat_completions' }
}

export function connectionBase(value: string, original?: string) {
  const base = value.trim().replace(/\/+$/, '')
  if (base === original) return base
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('请填写公网 HTTPS 的 API 根地址，不包含账号、查询参数或片段')
  if (/\/(chat\/completions|responses|messages|models)$/.test(url.pathname)) throw new Error('请填写 API 根地址，例如 https://example.com/v1，不要填写 /messages 或 /responses 等完整接口路径')
  return !url.pathname || url.pathname === '/' ? `${url.origin}/v1` : base
}

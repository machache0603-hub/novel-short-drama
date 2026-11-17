// 文本分组有效能力的展示换算。能力与候选状态完全来自服务端（与智能助手同一实现），这里只组织说明文字。
import type { RouteCandidateCapability, RouteCapabilities } from '../../../../api/modelRoutes'

const PROTOCOLS: Record<string, string> = { chat_completions: 'Chat Completions', responses: 'Responses', messages: 'Anthropic Messages' }
const FAMILIES: Record<string, string> = { generic: '通用兼容', deepseek: 'DeepSeek', openai: 'OpenAI', anthropic: 'Anthropic' }
const STATUS: Record<RouteCandidateCapability['status'], { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  active: { label: '参与路由', tone: 'success' },
  blocked: { label: '故障停用', tone: 'warning' },
  unavailable: { label: '不可用', tone: 'neutral' },
  invalid: { label: '配置无效', tone: 'danger' },
}

export interface CandidateView { key: string; name: string; status: string; tone: 'success' | 'danger' | 'warning' | 'neutral'; detail: string }
export interface CapabilityView {
  tone: 'success' | 'warning' | 'danger'
  title: string
  lines: string[]
  candidates: CandidateView[]
}

const nameOf = (c: RouteCandidateCapability) => c.providerName || c.provider
const list = (items: RouteCandidateCapability[]) => items.map(nameOf).join('、')

function candidateDetail(c: RouteCandidateCapability): string {
  if (c.status === 'blocked' || c.status === 'unavailable') return c.reason || ''
  const setup = [FAMILIES[c.family ?? ''] ?? c.family, PROTOCOLS[c.protocol ?? ''] ?? c.protocol].filter(Boolean).join(' · ')
  if (c.status === 'invalid') return [setup, c.reason].filter(Boolean).join('：')
  const tools = c.tools ? '工具：支持' : c.toolsDisabled === 'price' ? '工具：已在模型价格中关闭' : '工具：不支持'
  return [setup, tools, c.vision ? '图片输入：支持' : '图片输入：不支持'].filter(Boolean).join(' · ')
}

/** 无服务端结果（非文本分组或尚未计算）时返回 undefined；不默认任何能力。 */
export function capabilityView(caps?: RouteCapabilities): CapabilityView | undefined {
  if (!caps) return undefined
  const active = caps.candidates.filter(c => c.status === 'active')
  const candidates = caps.candidates.map(c => ({ key: `${c.provider}:${c.priority}`, name: nameOf(c), status: STATUS[c.status].label, tone: STATUS[c.status].tone, detail: candidateDetail(c) }))
  const lines: string[] = []
  const invalid = caps.candidates.filter(c => c.status === 'invalid')
  const skipped = caps.candidates.filter(c => c.status === 'blocked' || c.status === 'unavailable')
  if (caps.status !== 'ready') {
    if (caps.reason) lines.push(caps.reason + '。')
    if (invalid.length) lines.push(`配置无效：${list(invalid)}。`)
    if (skipped.length) lines.push(`未参与路由：${list(skipped)}。`)
    return { tone: 'danger', title: '能力未知（按不支持工具和图片处理）', lines, candidates }
  }
  const noTools = active.filter(c => !c.tools), noVision = active.filter(c => !c.vision)
  lines.push(`按 ${active.length} 个参与路由的候选计算：${list(active)}。`)
  if (noTools.length) lines.push(`${list(noTools)} 不支持工具调用，分组仅问答。`)
  if (noVision.length) lines.push(`${list(noVision)} 不支持图片输入，分组不接收图片。`)
  if (invalid.length) lines.push(`配置无效、发送前会被拒绝：${list(invalid)}。`)
  if (skipped.length) lines.push(`未参与路由：${list(skipped)}。`)
  const title = `${caps.tools ? '支持工具调用' : '仅问答'} · ${caps.vision ? '支持图片输入' : '不支持图片输入'}`
  return { tone: invalid.length || skipped.length ? 'warning' : 'success', title, lines, candidates }
}

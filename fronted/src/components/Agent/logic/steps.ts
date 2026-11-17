import type { AgentCall } from '../../../api/agent'
import { toolLabel } from './types'

// 工具步骤的展开详情：参数换成中文说明，读取结果只保留一句摘要（不展示原始数据）。
export interface StepLine { label: string; value: string }
export interface StepView { key: string; label: string; state: 'running' | 'done' | 'expired' | 'failed'; lines: StepLine[]; result: string }

const ARG_LABELS: Record<string, string> = { query: '搜索词', id: '任务', ids: '任务', commands: '修改命令', topic: '主题', section: '章节' }
const clip = (text: string, max = 200) => text.length > max ? `${text.slice(0, max)}…` : text

export function toolArgumentLines(args: Record<string, unknown> | undefined, titleOf: (id: string) => string): StepLine[] {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return []
  return Object.entries(args).flatMap(([key, value]): StepLine[] => {
    const label = ARG_LABELS[key] ?? key
    if (key === 'commands' && Array.isArray(value)) return [{ label, value: `${value.length} 条，见下方操作预览` }]
    if (key === 'ids' && Array.isArray(value)) return [{ label, value: clip(value.map(item => titleOf(String(item))).join('、')) }]
    if (key === 'id' && typeof value === 'string') return [{ label, value: titleOf(value) }]
    if (value === undefined || value === null || value === '') return []
    return [{ label, value: clip(typeof value === 'string' ? value : JSON.stringify(value)) }]
  })
}

const list = (items: unknown, field: string) => Array.isArray(items) ? items.map(item => item && typeof item === 'object' ? String((item as Record<string, unknown>)[field] ?? '') : '').filter(Boolean) : []
const names = (titles: string[]) => titles.length ? `：${titles.slice(0, 3).join('、')}${titles.length > 3 ? ' 等' : ''}` : ''

export function toolResultSummary(name: string, value: Record<string, unknown>) {
  if (typeof value.error === 'string' && value.error && name !== 'canvas.node_status') return `未完成：${clip(value.error, 80)}`
  if (name === 'docs.search') { const titles = list(value.sections, 'title'); return titles.length ? `找到 ${titles.length} 个文档章节${names(titles)}` : '没有找到相关文档' }
  if (name === 'canvas.summary') return `画布共 ${Number(value.total ?? 0)} 个任务${Number(value.selectedCount) ? `，已选 ${Number(value.selectedCount)} 个` : ''}`
  if (name === 'canvas.find_nodes') { const total = Number(value.total ?? 0); return total ? `找到 ${total} 个任务${names(list(value.nodes, 'title'))}` : '没有匹配的任务' }
  if (name === 'canvas.read_nodes') { const titles = list(value.nodes, 'title'); return `读取 ${titles.length} 个任务${names(titles)}` }
  if (name === 'canvas.node_status') return `「${String(value.title ?? '')}」状态：${String(value.status ?? '未知')}${value.error ? `，${clip(String(value.error), 80)}` : ''}`
  return ''
}

export function stepView(key: string, call: AgentCall, state: StepView['state'], titleOf: (id: string) => string, result = ''): StepView {
  return { key, label: toolLabel(call.name), state, lines: toolArgumentLines(call.arguments, titleOf), result }
}

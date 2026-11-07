import type { FlowNode, NodeRun } from './types'
import { assembleAutomaticInput, assembleEffectiveInput } from './nodeViews'
import { canEditConnectedText, hasVideoInputOverride, standaloneInput } from './taskInput'
import { currentImage } from './imageTask'

export type CanvasSearchField = '名称' | '提示词' | '内容' | '指令'
export interface CanvasSearchEntry {
  id: string
  title: string
  needsDetails?: boolean
  fields: { label: CanvasSearchField; text: string; normalized: string }[]
}

export interface CanvasSearchDetailSource {
  nodeId: string
  state: NodeRun
  historyOwnerId?: string
  resultId?: string
  resultRunId?: string
  edited?: boolean
}

// 首屏只索引名称；第一次输入搜索词时再计算完整正文及缺失的上游内容。
export function buildCanvasSearchTitles(nodes: readonly FlowNode[]): CanvasSearchEntry[] {
  return nodes.map(node => ({ id: node.id, title: node.title, needsDetails: true,
    fields: [{ label: '名称', text: node.title, normalized: node.title.replace(/\s+/gu, ' ').trim().toLocaleLowerCase() }] }))
}

/** Mirrors the effective-input source selection, including explicit empty overrides. */
export function canvasSearchDetailSources(
  node: FlowNode,
  nodeById: Map<string, FlowNode>,
  upstreamIdsByNode: Map<string, string[]>,
  runStates: Record<string, NodeRun>,
): CanvasSearchDetailSource[] {
  if ((node.role === 'image' && node.image?.prompt != null) || hasVideoInputOverride(node) || canEditConnectedText(node)) return []
  const missing: CanvasSearchDetailSource[] = []
  for (const id of new Set(upstreamIdsByNode.get(node.id) ?? [])) {
    const source = nodeById.get(id)
    if (!source || source.role === 'image' || source.mediaDisplayOnly) continue
    let selected: CanvasSearchDetailSource | undefined
    if (source.resultCurrentId) for (const owner of nodeById.values()) {
      const result = owner.resultHistory?.find(item => item.id === source.resultCurrentId)
      if (result) {
        selected = { nodeId: source.id, state: result.state, historyOwnerId: owner.id, resultId: result.id, resultRunId: result.runId, edited: result.editBase !== undefined }
        break
      }
    }
    const item = selected ?? (runStates[id] ? { nodeId: id, state: runStates[id] } : undefined)
    if (item?.state.outputTruncated) missing.push(item)
  }
  return missing
}
export interface CanvasSearchResult {
  id: string
  title: string
  excerpt: string
  matchedField: CanvasSearchField
}

function cleanText(text: string) { return text.replace(/\s+/gu, ' ').trim() }

// Search what the editor displays, not serialized reference IDs or old file names.
// Local attachments take precedence over a connected node using the same asset.
function visiblePrompt(text: string, node: FlowNode, nodeById: Map<string, FlowNode>, upstreamIds: readonly string[]) {
  if (!text.includes('{{')) return text
  const assets = new Map<string, string>()
  for (const item of [...node.image?.references ?? [], ...node.attachments ?? []]) assets.set(item.assetId, item.name)
  for (const id of upstreamIds) {
    const source = nodeById.get(id)
    if (!source) continue
    const image = source.role === 'image' ? currentImage(source) : undefined
    const attachments = source.role === 'image' ? image ? [image.attachment] : [] : source.attachments ?? []
    for (const item of attachments) {
      if (!assets.has(item.assetId)) assets.set(item.assetId, source.role === 'image' ? source.title : item.name)
    }
    if (image) for (const version of source.imageHistory ?? []) {
      if (!assets.has(version.attachment.assetId)) assets.set(version.attachment.assetId, source.title)
    }
  }
  return text.replace(/\{\{(附件|图片|任务|角色|参考图)[:：]\s*([^{}]+?)\s*\}\}/gu, (_token, kind: string, value: string) => {
    if (kind === '附件' || kind === '角色') return value.trim()
    if (kind === '参考图') return assets.get(value.trim()) ?? ''
    const boundary = value.search(/[:：]/u)
    if (boundary < 0) return ''
    const source = nodeById.get(value.slice(0, boundary).trim())
    const name = value.slice(boundary + 1).trim()
    return source && (kind === '任务' || source.role === 'image') ? source.title : name
  })
}

/** Full current prompts only: card previews are truncated and history is not current input. */
export function buildCanvasSearchIndex(
  nodes: readonly FlowNode[],
  nodeById: Map<string, FlowNode>,
  upstreamIdsByNode: Map<string, string[]>,
  runStates: Record<string, NodeRun>,
): CanvasSearchEntry[] {
  return nodes.map(node => {
    const fields: CanvasSearchEntry['fields'] = []
    const append = (label: CanvasSearchField, value: string) => {
      const text = cleanText(value)
      if (text) fields.push({ label, text, normalized: text.toLocaleLowerCase() })
    }
    const upstreamIds = upstreamIdsByNode.get(node.id) ?? []
    const prompt = node.role === 'image'
      ? node.image?.prompt ?? assembleAutomaticInput(node, nodeById, upstreamIdsByNode, runStates)
      : node.role === 'video'
        ? assembleEffectiveInput(node, nodeById, upstreamIdsByNode, runStates)
        : canEditConnectedText(node)
          ? standaloneInput(node)
          : assembleAutomaticInput(node, nodeById, upstreamIdsByNode, runStates)
    append('名称', node.title)
    append(node.role === 'input' || node.role === 'output' ? '内容' : '提示词', visiblePrompt(prompt, node, nodeById, upstreamIds))
    append('指令', visiblePrompt(node.instructions ?? '', node, nodeById, upstreamIds))
    const needsDetails = canvasSearchDetailSources(node, nodeById, upstreamIdsByNode, runStates).length > 0
    return { id: node.id, title: node.title, fields, ...(needsDetails ? { needsDetails: true } : {}) }
  })
}

function excerptAround(text: string, normalized: string, match: number) {
  // Lowercasing a few Unicode letters changes their UTF-16 length (e.g. İ).
  // Map the result offset back only for those fields so the match stays visible.
  let offset = match
  if (text.length !== normalized.length) {
    let lowerOffset = 0
    offset = 0
    for (const char of text) {
      if (lowerOffset >= match) break
      lowerOffset += char.toLocaleLowerCase().length
      offset += char.length
    }
  }
  const start = Math.max(0, offset - 24), end = Math.min(text.length, start + 90)
  return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/** Literal, case-insensitive matching; no cross-field or regular-expression matches. */
export function searchCanvas(index: readonly CanvasSearchEntry[], query: string): CanvasSearchResult[] {
  const term = cleanText(query).toLocaleLowerCase()
  if (!term) return []
  const results: CanvasSearchResult[] = []
  for (const entry of index) {
    for (const field of entry.fields) {
      const match = field.normalized.indexOf(term)
      if (match < 0) continue
      results.push({ id: entry.id, title: entry.title, excerpt: excerptAround(field.text, field.normalized, match), matchedField: field.label })
      break
    }
  }
  return results
}

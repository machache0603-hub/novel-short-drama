import type { ApiImageSubject } from '../../../api/workflow'
import type { FlowNode } from './types'

// 图片的「主体 + 形象」标注：同一主体（张三）可有多张不同形象（春装/冬装）的图片。
// 手动标注优先；未标注时只从「张三-冬装」「张三（冬装）」这类标题解析，不猜图片内容。
// 间隔号「·」常见于译名和地名（约翰·史密斯、营地·石台），不作为主体/形象分隔符。
export interface ImageSubjectInfo { name: string; look: string; keywords: string[]; isDefault: boolean; manual: boolean }

export const SUBJECT_NAME_MAX = 40
export const SUBJECT_LOOK_MAX = 40
export const LOOK_KEYWORD_MAX = 20
export const LOOK_KEYWORDS_LIMIT = 12

const imageExtension = /\.(?:png|jpe?g|webp|gif|avif)$/i
const kindPrefix = /^(?:人物|角色|场景|地点|道具|物品|参考图)(?:\s*[:：_-]\s*|\s+)/u
// 名称会写入正文对应行；与后端校验一致，禁止换行、花括号、等号和分号。
const forbidden = /[\r\n\0{}=；;]/u
const length = (value: string) => [...value].length

export function subjectKey(name: string) {
  return name.normalize('NFKC').trim().toLocaleLowerCase()
}

export function titleSubject(title: string): { name: string; look: string } | undefined {
  const stem = title.trim().replace(imageExtension, '').replace(kindPrefix, '').trim()
  const split = /^(.+?)\s*[（(]([^()（）]+)[)）]$/u.exec(stem) ?? /^(.+?)\s*[-－—–]\s*(.+)$/u.exec(stem)
  if (!split) return undefined
  const name = split[1].trim(), look = split[2].trim()
  if (!name || !look || length(name) > SUBJECT_NAME_MAX || length(look) > SUBJECT_LOOK_MAX || forbidden.test(name + look) || /^\d+$/u.test(look)) return undefined
  return { name, look }
}

export function imageSubjectOf(node: Pick<FlowNode, 'imageSubject' | 'title'>): ImageSubjectInfo | undefined {
  const manual = node.imageSubject
  if (manual?.name?.trim()) {
    return { name: manual.name.trim(), look: manual.look?.trim() ?? '', keywords: (manual.keywords ?? []).map(item => item.trim()).filter(Boolean), isDefault: !!manual.default, manual: true }
  }
  const parsed = titleSubject(node.title)
  return parsed ? { ...parsed, keywords: [], isDefault: false, manual: false } : undefined
}

// 画布角标只显示手动标注；标题解析的结果已在标题里，不重复显示。
export function imageSubjectBadge(node: Pick<FlowNode, 'imageSubject' | 'title' | 'role' | 'imageDisplayOnly'>) {
  if (node.role !== 'image' && !node.imageDisplayOnly) return ''
  const subject = imageSubjectOf(node)
  if (!subject?.manual) return ''
  return `${subject.name}${subject.look ? ` · ${subject.look}` : ''}${subject.isDefault ? ' ★' : ''}`
}

export function parseLookKeywords(text: string) {
  const seen = new Set<string>()
  return text.split(/[,，、\s]+/u).map(item => item.trim()).filter(item => {
    const key = item.toLocaleLowerCase()
    if (!item || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function imageSubjectError(name: string, look: string, keywords: string[]) {
  if (!name.trim()) return look.trim() || keywords.length ? '请先填写主体名称。' : ''
  if (length(name.trim()) > SUBJECT_NAME_MAX) return `主体名称最多 ${SUBJECT_NAME_MAX} 字。`
  if (length(look.trim()) > SUBJECT_LOOK_MAX) return `形象名称最多 ${SUBJECT_LOOK_MAX} 字。`
  if (forbidden.test(name + look + keywords.join(''))) return '名称不能包含换行、花括号、等号或分号。'
  if (keywords.length > LOOK_KEYWORDS_LIMIT) return `关键词最多 ${LOOK_KEYWORDS_LIMIT} 个。`
  if (keywords.some(item => length(item) > LOOK_KEYWORD_MAX)) return `每个关键词最多 ${LOOK_KEYWORD_MAX} 字。`
  return ''
}

export interface ImageSubjectPatch { name: string; look?: string; keywords?: string[]; default?: boolean }

function cleanSubject(value: ImageSubjectPatch): ApiImageSubject | undefined {
  const name = value.name.trim(), look = value.look?.trim() ?? '', keywords = value.keywords ?? []
  if (!name) return undefined
  return { name, ...(look ? { look } : {}), ...(keywords.length ? { keywords } : {}), ...(value.default ? { default: true } : {}) }
}

// 同一主体最多一个默认形象：新设默认时取消其他同名主体图片的默认标记。
export function applyImageSubjects(nodes: FlowNode[], patches: ReadonlyMap<string, ImageSubjectPatch | null>): FlowNode[] {
  const defaults = new Map<string, string>()
  for (const [id, patch] of patches) {
    const subject = patch && cleanSubject(patch)
    if (subject?.default) defaults.set(subjectKey(subject.name), id)
  }
  let changed = false
  const next = nodes.map(node => {
    if (node.role !== 'image' && !node.imageDisplayOnly) return node
    let subject = node.imageSubject
    if (patches.has(node.id)) {
      const patch = patches.get(node.id)
      subject = patch ? cleanSubject(patch) : undefined
    }
    if (subject?.default && defaults.has(subjectKey(subject.name)) && defaults.get(subjectKey(subject.name)) !== node.id) {
      subject = { ...subject }
      delete subject.default
    }
    if (JSON.stringify(subject ?? null) === JSON.stringify(node.imageSubject ?? null)) return node
    changed = true
    const updated = { ...node }
    if (subject) updated.imageSubject = subject
    else delete updated.imageSubject
    return updated
  })
  return changed ? next : nodes
}

// 主体名称联想：本画布已标注的主体 + 锦囊角色卡名称，按出现次数排序，去重。
export function subjectSuggestions(nodes: readonly FlowNode[], characterNames: readonly string[] = []) {
  const counts = new Map<string, { name: string; count: number; looks: Set<string> }>()
  for (const node of nodes) {
    if (node.role !== 'image' && !node.imageDisplayOnly) continue
    const subject = imageSubjectOf(node)
    if (!subject) continue
    const key = subjectKey(subject.name)
    const item = counts.get(key) ?? { name: subject.name, count: 0, looks: new Set<string>() }
    item.count++
    if (subject.look) item.looks.add(subject.look)
    counts.set(key, item)
  }
  for (const name of characterNames) {
    const trimmed = name.trim(), key = subjectKey(trimmed)
    if (trimmed && length(trimmed) <= SUBJECT_NAME_MAX && !forbidden.test(trimmed) && !counts.has(key)) counts.set(key, { name: trimmed, count: 0, looks: new Set() })
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).map(item => ({ name: item.name, looks: [...item.looks] }))
}

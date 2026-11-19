import type { MatchCandidate } from './referenceMatch'
import { maskReferenceText } from './referenceMatchText'
import { subjectKey } from './imageSubjects'
import { candidateKind } from './referenceMatchScope'

export type LookSource = 'text' | 'default' | 'ambiguous' | 'none'
export interface LookChoice { key: string; reason: string; source: LookSource }

const normalized = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase()

// 同一主体的多个形象：只在该主体自己的介绍条目（无介绍时为整段正文）里找形象名或关键词。
// 恰好命中一个形象才预选；同时提到多个形象则待选；没写明时才用手动设置的默认形象。
export function pickLook(text: string, candidates: MatchCandidate[]): LookChoice {
  const plain = normalized(maskReferenceText(text))
  const available = candidates.filter(candidate => !candidate.blocked)
  const hits = available.flatMap(candidate => {
    const terms = [candidate.look ?? '', ...candidate.lookKeywords ?? []].map(normalized).filter(Boolean)
    const term = terms.filter(item => plain.includes(item)).sort((a, b) => [...b].length - [...a].length)[0]
    return term ? [{ candidate, term }] : []
  })
  // 「冬装」与「冬装破损」同时命中时，只保留更长、更具体的形象名。
  const kept = hits.filter(hit => !hits.some(other => other !== hit && other.term.length > hit.term.length && other.term.includes(hit.term)))
  const keys = new Set(kept.map(hit => hit.candidate.key))
  if (keys.size === 1) return { key: kept[0].candidate.key, reason: `正文写明形象：${kept[0].candidate.look || kept[0].term}`, source: 'text' }
  if (keys.size > 1) return { key: '', reason: `正文同时提到 ${keys.size} 个形象，请选择本任务使用的一个`, source: 'ambiguous' }
  const defaults = available.filter(candidate => candidate.lookDefault)
  if (defaults.length === 1) return { key: defaults[0].key, reason: `正文未写明形象，已预选默认形象「${defaults[0].look || defaults[0].title}」`, source: 'default' }
  return { key: '', reason: `「${available[0]?.subject ?? '该主体'}」有 ${candidates.length} 个形象，正文未写明，请选择`, source: 'none' }
}

// 至少两张同主体图片且带形象名时，按形象切换而不是当作普通同名候选。
export function isLookGroup(candidates: MatchCandidate[]) {
  if (candidates.length < 2 || !candidates.some(candidate => candidate.look)) return false
  // 没标注主体的同名图片（如标题就是「张三」）视为该主体的基础形象。
  const subjects = new Set(candidates.map(candidate => subjectKey(candidate.subject ?? candidate.name)))
  return subjects.size === 1
}

// 已绑定稳定引用的形象可切换到同一主体、同一类型的其他画布图片；其余图片仍不改绑。
export function lookSiblings(bound: MatchCandidate | undefined, candidates: MatchCandidate[]) {
  if (!bound?.subject || !bound.sourceId) return []
  const key = subjectKey(bound.subject), kind = candidateKind(bound)
  return candidates.filter(candidate => candidate.key !== bound.key && candidate.sourceId && candidate.subject && subjectKey(candidate.subject) === key && candidateKind(candidate) === kind)
}

// 对应行写成「张三（冬装）」；名称里已含形象时不重复追加。
export function lookMappingName(name: string, candidate?: MatchCandidate) {
  const trimmed = name.trim(), look = candidate?.look?.trim()
  return look && !trimmed.includes(look) ? `${trimmed}（${look}）` : trimmed
}

// 恢复上次对应名称时去掉当时追加的形象后缀，换形象后不会叠成「张三（冬装）（夏装）」。
export function stripLookSuffix(name: string, candidate?: MatchCandidate) {
  const look = candidate?.look?.trim()
  return look && name.endsWith(`（${look}）`) && name.length > look.length + 2 ? name.slice(0, -(look.length + 2)) : name
}

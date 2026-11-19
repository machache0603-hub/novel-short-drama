import type { ReferenceMatchImage, ReferenceMatchRequest, ReferenceMatchResult } from '../../../api/agent'
import type { MatchCandidate, MatchRow, ReferenceMatchPlan } from './referenceMatch'
import { bodyWithoutMapping, referenceRowKind, referenceRowPending } from './referenceMatch'
import { candidateKind } from './referenceMatchScope'

// 参考图 AI 匹配只发送需要判断的条目和候选图片的文字信息（勾选识别图片时由服务器附缩略图）；
// 结果只预选并标注“AI 建议”，不覆盖手动选择或跳过的条目，确认时仍按原规则校验。

export const AI_MATCH_BODY_LIMIT = 12000
const ROW_CANDIDATE_LIMIT = 24
const CANDIDATE_LIMIT = 300
const clip = (value: string, limit: number) => [...value].slice(0, limit).join('')

// 正文提到、仍有不确定性（待选、模糊、同名多图或多形象）的条目才交给 AI。手动选择、跳过、
// 沿用上次对应、已有正文引用，以及介绍里明确写了形象而已预选的条目不再交给 AI，避免把确定结果换掉。
export function aiMatchRows(plan: ReferenceMatchPlan) {
  return plan.rows.flatMap((row, index) => {
    const mentioned = row.matched || row.retained || row.enabled
    const decided = row.manualSelection || row.skipped || row.retained && !!row.selected || !!row.stableKeys?.length
    const uncertain = referenceRowPending(row) || row.fuzzy || row.candidates.length > 1 && row.lookSource !== 'text'
    return mentioned && !decided && uncertain ? [index] : []
  })
}

export interface AiMatchPayload { request: ReferenceMatchRequest; rows: Map<string, number>; candidates: Map<string, string> }

export function buildAiMatchRequest(plan: ReferenceMatchPlan, canvasId: string, model: string, vision: boolean): AiMatchPayload {
  const indexes = aiMatchRows(plan)
  const all = new Map<string, MatchCandidate>()
  // 条目自己的候选优先，其次是全部画布图片，超过上限时截断后者。
  for (const index of indexes) for (const candidate of plan.rows[index].candidates) all.set(candidate.key, candidate)
  for (const candidate of plan.available ?? []) if (!all.has(candidate.key)) all.set(candidate.key, candidate)
  const chosen = [...all.values()].filter(candidate => !candidate.blocked).slice(0, CANDIDATE_LIMIT)
  const ids = new Map<string, string>(), keys = new Map<string, string>()
  const candidates: ReferenceMatchImage[] = chosen.map((candidate, i) => {
    const id = `c${i + 1}`
    ids.set(candidate.key, id); keys.set(id, candidate.key)
    const kind = candidateKind(candidate)
    return { id, assetId: candidate.assetId, title: clip(candidate.title, 200), ...(candidate.fileName && candidate.fileName !== candidate.title ? { fileName: clip(candidate.fileName, 200) } : {}),
      ...(candidate.subject ? { subject: candidate.subject } : {}), ...(candidate.look ? { look: candidate.look } : {}), ...(candidate.lookKeywords?.length ? { keywords: candidate.lookKeywords.slice(0, 12) } : {}), ...(kind ? { kind } : {}) }
  })
  const rows = new Map<string, number>()
  const requestRows = indexes.map((index, i) => {
    const row = plan.rows[index], id = `r${i + 1}`
    rows.set(id, index)
    const preferred = row.candidates.flatMap(candidate => ids.get(candidate.key) ?? []).slice(0, ROW_CANDIDATE_LIMIT)
    const text = [row.text?.trim(), row.basis ? `造型依据：${row.basis}` : '', row.originalName && row.originalName !== row.name ? `原文：${row.originalName}` : ''].filter(Boolean).join('\n')
    return { id, name: clip(row.name.trim() || row.originalName || '参考图', 120), kind: referenceRowKind(row, plan.prompt), ...(text ? { text: clip(text, 2000) } : {}), ...(preferred.length ? { candidates: preferred } : {}) }
  })
  return { request: { canvasId, model, vision, body: clip(bodyWithoutMapping(plan.prompt), AI_MATCH_BODY_LIMIT), rows: requestRows, candidates }, rows, candidates: keys }
}

// 把建议写进核对计划：只改未手动选择、未跳过的条目；稳定引用只允许同主体形象；不可用图片只记录理由。
export function applyAiSuggestions(plan: ReferenceMatchPlan, payload: AiMatchPayload, result: ReferenceMatchResult) {
  const available = new Map((plan.available ?? []).map(candidate => [candidate.key, candidate]))
  let selected = 0, empty = 0
  const rows = plan.rows.map(row => row)
  for (const suggestion of result.suggestions) {
    const index = payload.rows.get(suggestion.row)
    if (index === undefined) continue
    const row = rows[index]
    if (row.manualSelection || row.skipped) continue
    const key = suggestion.candidate ? payload.candidates.get(suggestion.candidate) : undefined
    const candidate = key ? row.candidates.find(item => item.key === key) ?? available.get(key) : undefined
    const locked = !!key && !!row.stableKeys?.length && !row.stableKeys.includes(key) && !row.lookSiblings?.includes(key)
    if (!key || !candidate || candidate.blocked || locked) {
      empty++
      const note = !key ? '' : locked ? '（已有引用不能改绑到这张图）' : '（该图片当前不可用）'
      rows[index] = { ...row, ai: { candidate: '', reason: `${suggestion.reason || '没有找到合适的图片'}${note}` } }
      continue
    }
    selected++
    rows[index] = { ...row, enabled: true, skipped: false, selected: key, ai: { candidate: key, reason: suggestion.reason },
      candidates: row.candidates.some(item => item.key === key) ? row.candidates : [...row.candidates, candidate] }
  }
  return { plan: { ...plan, rows }, selected, empty }
}

export function formatYuan(micros: number) {
  const yuan = micros / 1000000
  return `¥${yuan.toFixed(yuan > 0 && yuan < 0.01 ? 4 : 2)}`
}

export function aiRowNote(row: MatchRow) {
  if (!row.ai) return ''
  if (!row.ai.candidate) return `AI 未选图：${row.ai.reason}`
  return row.ai.candidate === row.selected ? `AI 建议：${row.ai.reason || '与描述最接近'}` : ''
}

import type { EditableGraph } from './types'
import type { FlowNode, NodeAttachment } from './types'
import type { ApiImageReferenceLimits, ApiVideoModel } from '../../../api/workflow'
import { mentionReferencePatch } from './mentionReferencePatch'
import { currentImage } from './imageTask'
import { connectCanvasNodes } from './canvasConnections'
import { disconnectReferenceSource } from './disconnectReference'
import { editableInputPatch, hasTextUpstream } from './taskInput'
import { explicitReferenceFilenames, findReferenceFilenames, replaceReferenceText, type ReferenceNameAnchor } from './referenceMatchText'
import { candidateKind, scriptReferences, type ReferenceSubjectKind } from './referenceMatchScope'
import { referenceSuggestions } from './referenceMatchSuggestions'
import { imageSubjectOf, subjectKey } from './imageSubjects'
import { isLookGroup, lookMappingName, lookSiblings, pickLook, stripLookSuffix, type LookSource } from './referenceLooks'
import { parseReferenceMappingBlock, referenceMappingPrompt, referenceMappingPrefix, validReferenceMappingName, type PreviousReferenceMapping, type ReferenceMappingEntry, type ReferenceMappingKind } from './referenceMappingBlock'
import { videoPromptLengthError } from './videoModes'

// subject/look 来自画布图片的主体与形象标注（或「张三·冬装」类标题）；kind 是图片的手动分类。
export interface MatchCandidate { key: string; assetId: string; sourceId?: string; title: string; name: string; fileName: string; connected: boolean; blocked?: string; matchReason?: string; staged?: NodeAttachment; subject?: string; look?: string; lookKeywords?: string[]; lookDefault?: boolean; kind?: ReferenceSubjectKind }
// kind 是本次核对的手动覆盖；自动类型从原对应块、介绍及当前候选按优先级推导。
// lookGroup 表示候选是同一主体的多个形象；lookSiblings 是稳定引用允许切换到的同主体其他形象。
// text 是该条目的介绍原文（AI 匹配时作为数据发送）；ai 是 AI 匹配给出的建议，只用于显示，确认时与手动选择同样校验。
export interface MatchRow { name: string; kind?: ReferenceMappingKind; scriptKind?: ReferenceSubjectKind; candidates: MatchCandidate[]; selected: string; enabled: boolean; matched: boolean; retained: boolean; filenames?: string[]; reason?: string; fuzzy?: boolean; originalName?: string; nameAnchors?: ReferenceNameAnchor[]; skipped?: boolean; stableKeys?: string[]; manualOnly?: boolean; manualSelection?: boolean; basis?: string; lookGroup?: boolean; lookSource?: LookSource; lookSiblings?: string[]; text?: string; ai?: { candidate: string; reason: string } }
export interface ReferenceMatchPlan { targetId: string; prompt: string; rows: MatchRow[]; structured?: boolean; available?: MatchCandidate[]; workflowId?: string; opening?: number }

export function referenceRowPending(row: MatchRow) {
  return !row.skipped && (row.enabled || row.matched) && (!row.enabled || !row.candidates.some(candidate => candidate.key === row.selected))
}

// 手动选择只改核对计划；取消时没有附件、连线或正文需要回滚。
export function chooseReferenceCandidate(row: MatchRow, candidate: MatchCandidate): MatchRow {
  if (row.stableKeys?.length && !row.stableKeys.includes(candidate.key) && !row.lookSiblings?.includes(candidate.key)) throw new Error('已有引用不能重新绑定，请先在正文中修正失效引用。')
  if (candidate.blocked) throw new Error(candidate.blocked)
  return { ...row, enabled: true, skipped: false, selected: candidate.key, manualSelection: true,
    // 形象组保持形象顺序；其他候选沿用原规则把所选图片放到最后。
    candidates: row.lookGroup && row.candidates.some(item => item.key === candidate.key) ? row.candidates.map(item => item.key === candidate.key ? candidate : item) : [...row.candidates.filter(item => item.key !== candidate.key), candidate] }
}

export function stagedReferenceCandidate(item: NodeAttachment): MatchCandidate {
  if (item.kind !== 'img' || !item.assetId) throw new Error('请选择一张图片。')
  return { key: `asset:${item.assetId}`, assetId: item.assetId, title: item.name, name: referenceName(item.name), fileName: item.name, connected: false, staged: { ...item } }
}

export function referenceName(title: string) {
  return title.trim().replace(/\.(png|jpe?g|webp|gif|avif)$/i, '').replace(/^(?:人物|角色|场景|道具|参考图)(?:\s*[:：_-]\s*|\s+)/, '').trim()
}

export function bodyWithoutMapping(prompt: string) {
  const block = parseReferenceMappingBlock(prompt)
  if (block) return block.body
  const first = prompt.split(/\r?\n/, 1)[0]
  // 只替换本功能生成的完整对应行；用户正文中的普通说明不动。
  return /^参考图对应：(?:\{\{(?:图片:[^{}]+|参考图:[^{}]+)\}\} [^，\r\n{}]+，)+$/.test(first) ? prompt.slice(first.length).replace(/^\r?\n/, '') : prompt
}

export function previousMappings(prompt: string) {
  const block = parseReferenceMappingBlock(prompt)
  if (block) return block.mappings
  const mappings = new Map<string, PreviousReferenceMapping>()
  if (bodyWithoutMapping(prompt) === prompt) return mappings
  for (const match of prompt.split(/\r?\n/, 1)[0].matchAll(/\{\{(?:图片:([^:{}]+):[^{}]*|参考图:([^{}]+))\}\} ([^，\r\n{}]+)，/g)) {
    mappings.set(match[1] ? `node:${match[1]}` : `asset:${match[2]}`, { name: match[3] })
  }
  return mappings
}

export function referenceRowKind(row: MatchRow, prompt: string): ReferenceMappingKind {
  const candidate = row.candidates.find(item => item.key === row.selected) ?? row.candidates[0]
  return row.kind ?? previousMappings(prompt).get(row.selected)?.kind ?? row.scriptKind ?? (candidate && candidateKind(candidate)) ?? 'other'
}

// 对应行里的名称：同主体多形象时自动带上所选形象，如「张三（冬装）」。
export function referenceMappingName(row: MatchRow) {
  const candidate = row.candidates.find(item => item.key === row.selected)
  return candidate?.look ? lookMappingName(row.name, candidate) : row.name.trim()
}

function searchableMappingBody(prompt: string) {
  const body = bodyWithoutMapping(prompt), preserved = referenceMappingPrefix(body)
  return preserved ? preserved.prefix.replace(/[^\r\n]/g, ' ') + preserved.body : body
}

function filenameBinding(candidate: MatchCandidate, name = candidate.name) {
  return { key: candidate.key, names: [name, candidate.name, candidate.title, candidate.fileName],
    token: candidate.sourceId ? `{{图片:${candidate.sourceId}:${candidate.title.replace(/[{}]/g, '') || '参考图'}}}` : `{{参考图:${candidate.assetId}}}` }
}

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function stableTokenPattern(key: string) {
  const id = escapePattern(key.slice(key.indexOf(':') + 1))
  return key.startsWith('node:') ? new RegExp(`\\{\\{图片[:：]\\s*${id}\\s*[:：][^{}]*\\}\\}`, 'g') : new RegExp(`\\{\\{参考图[:：]\\s*${id}\\s*\\}\\}`, 'g')
}

// 已有稳定引用换成同主体另一形象：只替换该引用记号本身，正文其他文字保持原样。
function rebindStableTokens(segments: { text: string; kind?: string }[], rebinds: { from: string[]; token: string }[]) {
  let count = 0
  const out: { text: string; kind?: 'filename' | 'name' | 'look' }[] = []
  for (const segment of segments) {
    if (segment.kind) { out.push(segment as { text: string; kind?: 'filename' | 'name' }); continue }
    let parts: { text: string; kind?: 'look' }[] = [{ text: segment.text }]
    for (const rebind of rebinds) for (const key of rebind.from) {
      parts = parts.flatMap(part => {
        if (part.kind) return [part]
        const pieces: { text: string; kind?: 'look' }[] = []
        let start = 0
        for (const match of part.text.matchAll(stableTokenPattern(key))) {
          pieces.push({ text: part.text.slice(start, match.index) }, { text: rebind.token, kind: 'look' })
          start = match.index + match[0].length
          count++
        }
        pieces.push({ text: part.text.slice(start) })
        return pieces
      })
    }
    out.push(...parts.filter(part => part.text || part.kind))
  }
  return { segments: out, count }
}

function rowRebinds(plan: ReferenceMatchPlan) {
  return plan.rows.flatMap(row => {
    if (!row.enabled || row.skipped || !row.stableKeys?.length || row.stableKeys.includes(row.selected)) return []
    const candidate = row.candidates.find(item => item.key === row.selected)
    return candidate && row.lookSiblings?.includes(candidate.key) ? [{ row, candidate, from: row.stableKeys, token: filenameBinding(candidate).token }] : []
  })
}

export function previewReferenceReplacement(plan: ReferenceMatchPlan) {
  const names: (ReferenceNameAnchor & { key: string; token: string })[] = []
  const bindings = plan.rows.filter(row => row.enabled && !row.skipped).flatMap(row => {
    const candidate = row.candidates.find(item => item.key === row.selected)
    if (!candidate) return []
    const binding = filenameBinding(candidate, row.name)
    for (const anchor of row.nameAnchors ?? []) names.push({ ...anchor, key: binding.key, token: binding.token })
    return [{ ...binding, names: [...binding.names, ...row.filenames ?? []] }]
  })
  const body = bodyWithoutMapping(plan.prompt), preserved = referenceMappingPrefix(body)
  const length = preserved?.length ?? 0
  const replaced = replaceReferenceText(body.slice(length), bindings, names.filter(anchor => anchor.start >= length).map(anchor => ({ ...anchor, start: anchor.start - length, end: anchor.end - length })))
  const rebinds = rowRebinds(plan)
  const rebound = rebinds.length ? rebindStableTokens(replaced.segments, rebinds) : { segments: replaced.segments, count: 0 }
  const lookCounts = new Map(rebinds.map(rebind => [rebind.candidate.key, rebind.from.reduce((sum, key) => sum + (replaced.text.match(stableTokenPattern(key))?.length ?? 0), 0)]))
  const replacement = { ...replaced, text: rebound.segments.map(segment => segment.text).join(''), segments: rebound.segments, lookCount: rebound.count, lookCounts, count: replaced.count + rebound.count }
  return preserved ? { ...replacement, text: preserved.prefix + replacement.text, segments: [{ text: preserved.prefix }, ...replacement.segments] } : replacement
}

export function previewReferenceMatch(plan: ReferenceMatchPlan) {
  const replacement = previewReferenceReplacement(plan)
  const entries = plan.rows.filter(row => row.enabled && !row.skipped).flatMap(row => {
    const candidate = row.candidates.find(item => item.key === row.selected)
    return candidate ? [{ name: referenceMappingName(row), token: filenameBinding(candidate).token }] : []
  })
  const text = referenceMappingPrompt(entries, replacement.text, plan.prompt), prefix = text.slice(0, text.length - replacement.text.length)
  return { ...replacement, text, hasMappings: entries.length > 0, segments: [{ text: prefix }, ...replacement.segments] }
}

export function referenceMatchLengthError(prompt: string, target?: FlowNode, model?: ApiVideoModel) {
  const error = target?.role === 'video' ? videoPromptLengthError(prompt, model, target.video ?? {}) : ''
  return error ? `加入对应说明后超出长度上限：${error}` : ''
}

function categoryKind(category: FlowNode['imageCategory']): ReferenceSubjectKind | undefined {
  return category === 'character' ? 'person' : category === 'scene' || category === 'prop' ? category : undefined
}

export function referenceCandidates(graph: EditableGraph, targetId: string): MatchCandidate[] {
  const target = graph.nodes.find(node => node.id === targetId)
  if (!target) return []
  const own = (target.role === 'image' ? target.image?.references : target.attachments) ?? []
  const candidates: MatchCandidate[] = own.filter(item => item.kind === 'img').map(item => ({ key: `asset:${item.assetId}`, assetId: item.assetId, title: item.name, name: referenceName(item.name), fileName: item.name, connected: true }))
  for (const source of graph.nodes) {
    if (source.id === targetId || source.role !== 'image') continue
    const image = currentImage(source)
    if (!image) continue
    const connected = graph.edges.some(edge => edge.from === source.id && edge.to === targetId && edge.kind !== 'version')
    const blocked = connected ? undefined : connectCanvasNodes(graph.nodes, graph.edges, source.id, targetId, 'right', 'left').error
    const subject = imageSubjectOf(source), kind = categoryKind(source.imageCategory)
    candidates.push({ key: `node:${source.id}`, assetId: image.attachment.assetId, sourceId: source.id, title: source.title, name: referenceName(source.title), fileName: image.attachment.name, connected, blocked,
      ...(subject ? { subject: subject.name, look: subject.look || undefined, lookKeywords: subject.keywords.length ? subject.keywords : undefined, lookDefault: subject.isDefault || undefined } : {}),
      ...(kind ? { kind } : {}) })
  }
  return candidates
}

// 同主体多形象排序：默认形象在前，其余按画布顺序；不改变其他候选的原有顺序。
function lookOrder(candidates: MatchCandidate[]) {
  return isLookGroup(candidates) ? [...candidates].sort((a, b) => Number(!!b.lookDefault) - Number(!!a.lookDefault)) : candidates
}

export function prepareReferenceMatch(graph: EditableGraph, targetId: string, prompt: string): ReferenceMatchPlan {
  const previous = previousMappings(prompt)
  const previousOrder = new Map([...previous.keys()].map((key, index) => [key, index]))
  const candidates = referenceCandidates(graph, targetId)
  const scope = scriptReferences(searchableMappingBody(prompt))
  const restoredName = (candidate: MatchCandidate) => stripLookSuffix(previous.get(candidate.key)!.name, candidate)
  if (scope.structured) {
    const used = new Set<string>()
    const rows: MatchRow[] = scope.references.map(reference => {
      const suggestion = referenceSuggestions(reference, candidates)
      const basisChoices = reference.manualOnly && reference.basis ? referenceSuggestions({ ...reference, name: reference.basis }, candidates).candidates : []
      const bound = reference.keys.length ? suggestion.candidates.find(candidate => reference.keys.includes(candidate.key)) : undefined
      const siblings = lookSiblings(bound, candidates).map(candidate => ({ ...candidate, matchReason: candidate.look ? `形象：${candidate.look}` : '同一主体' }))
      const merged = [...new Map([...suggestion.candidates, ...siblings, ...basisChoices].map(candidate => [candidate.key, candidate])).values()]
      const choices = lookOrder(merged.slice(0, reference.manualOnly ? 6 : undefined))
      choices.forEach(candidate => used.add(candidate.key))
      const available = choices.filter(candidate => !candidate.blocked)
      const lookGroup = suggestion.exact && !reference.manualOnly && isLookGroup(choices)
      const look = lookGroup ? pickLook(reference.text ?? reference.name, choices) : undefined
      const saved = suggestion.exact && !reference.manualOnly ? available.find(candidate => previous.has(candidate.key)) : undefined
      // 已有稳定引用默认保持原图；仅当介绍明确写了同主体另一形象时预选替换。
      const selected = bound ? look?.source === 'text' ? look.key : bound.blocked ? '' : bound.key
        : look?.source === 'text' ? look.key : saved?.key ?? (look?.source === 'default' ? look.key : suggestion.exact && !reference.manualOnly && available.length === 1 ? available[0].key : '')
      const chosen = choices.find(candidate => candidate.key === selected)
      const lookReason = look && (bound ? look.source === 'text' && look.key !== bound.key ? `${look.reason}，确认后替换原引用` : '已有引用；可切换同一主体的其他形象' : look.reason)
      return { name: saved ? restoredName(saved) : referenceName(reference.name) || choices[0]?.subject || choices[0]?.name || '参考图', scriptKind: reference.kind, candidates: choices,
        filenames: reference.filenames, nameAnchors: reference.nameAnchors, text: reference.text, matched: true, retained: !!saved && saved === chosen, enabled: available.length > 0 && !reference.manualOnly,
        selected, stableKeys: reference.keys, manualOnly: reference.manualOnly, basis: reference.basis,
        ...(lookGroup ? { lookGroup, lookSource: look?.source } : {}), ...(siblings.length ? { lookSiblings: siblings.map(candidate => candidate.key), lookGroup: true } : {}),
        fuzzy: choices.length > 0 && !suggestion.exact, originalName: reference.filenames[0] || reference.name,
        reason: lookReason ?? (reference.manualOnly ? '群像或文字依据需要人工指定图片，也可明确不引用' : !choices.length ? '介绍中指定的参考图未找到，请手动选择图片或明确不引用' : !suggestion.exact ? '名称相近，请核对图片后点选；不会自动采用' : '已匹配介绍中指定的参考图') }
    })
    const unused = new Map<string, MatchCandidate[]>()
    for (const candidate of candidates) {
      if (used.has(candidate.key)) continue
      const key = candidate.name.normalize('NFKC').toLocaleLowerCase()
      unused.set(key, [...unused.get(key) ?? [], candidate])
    }
    for (const choices of unused.values()) {
      const available = choices.filter(candidate => !candidate.blocked)
      rows.push({ name: choices[0].name, candidates: choices, matched: false, retained: false, enabled: false,
        selected: available.length === 1 ? available[0].key : '', reason: '介绍中未指定，可手动勾选' })
    }
    return { targetId, prompt, rows, structured: true, available: candidates }
  }
  // 无介绍时按主体分组：同一主体的多个形象合为一项，按主体名或各图片名称在正文中定位。
  const groupKey = (candidate: MatchCandidate) => candidate.subject && candidate.sourceId ? `subject:${subjectKey(candidate.subject)}` : candidate.name.normalize('NFKC').toLocaleLowerCase()
  const groups = new Map<string, MatchCandidate[]>()
  for (const candidate of candidates) {
    const key = groupKey(candidate)
    groups.set(key, [...groups.get(key) ?? [], candidate])
  }
  const body = searchableMappingBody(prompt).normalize('NFKC').toLocaleLowerCase()
  const filenames = explicitReferenceFilenames(body)
  let searchable = body.replace(/\{\{[^{}]*\}\}|\b[a-z][a-z\d+.-]*:\/\/[^\s<>"“”]+/gi, match => ' '.repeat(match.length))
  for (const filename of filenames) searchable = searchable.slice(0, filename.start) + ' '.repeat(filename.end - filename.start) + searchable.slice(filename.end)
  const hits: { key: string; start: number; end: number }[] = []
  for (const [key, members] of groups) {
    const terms = new Set([key.startsWith('subject:') ? key.slice(8) : key, ...members.map(candidate => candidate.name.normalize('NFKC').toLocaleLowerCase())])
    for (const term of terms) {
      // 普通短提示词仍可按名称匹配，但单字、纯数字不能从叙述或时间码里猜主体。
      if ([...term].length < 2 || /^\d+$/u.test(term)) continue
      let start = searchable.indexOf(term)
      while (start !== -1) {
        const end = start + term.length
        if (!(/[a-z0-9]/i.test(term[0]) && /[a-z0-9]/i.test(searchable[start - 1] ?? '')) && !(/[a-z0-9]/i.test(term.at(-1)!) && /[a-z0-9]/i.test(searchable[end] ?? ''))) hits.push({ key, start, end })
        start = searchable.indexOf(term, start + term.length)
      }
    }
  }
  const positions = new Map<string, number>()
  let end = -1
  for (const hit of hits.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (hit.end <= end) continue
    end = hit.end
    if (!positions.has(hit.key)) positions.set(hit.key, hit.start)
  }
  const candidateGroups = new Map(candidates.map(candidate => [candidate.key, groupKey(candidate)]))
  const fileHits = findReferenceFilenames(body, candidates.map(candidate => filenameBinding(candidate)))
  for (const hit of fileHits) {
    for (const candidateKey of hit.keys) {
      const key = candidateGroups.get(candidateKey)!
      positions.set(key, Math.min(positions.get(key) ?? Infinity, hit.start))
    }
  }
  const rows: MatchRow[] = [...groups].map(([key, members]) => {
    const choices = lookOrder(members)
    const matched = positions.has(key)
    const available = choices.filter(candidate => !candidate.blocked)
    const saved = available.find(candidate => previous.has(candidate.key))
    const lookGroup = isLookGroup(choices)
    const look = lookGroup ? pickLook(searchableMappingBody(prompt), choices) : undefined
    const selected = look?.source === 'text' ? look.key : saved?.key ?? (look?.source === 'default' ? look.key : available.length === 1 ? available[0].key : '')
    return { name: saved ? restoredName(saved) : key.startsWith('subject:') ? choices[0].subject! : choices[0].name, candidates: choices, matched, retained: !!saved && saved.key === selected, enabled: !!saved || matched && available.length > 0, selected,
      ...(lookGroup ? { lookGroup, lookSource: look?.source, reason: look?.reason } : {}) }
  }).sort((a, b) => Number(b.enabled) - Number(a.enabled) || (previousOrder.get(a.selected) ?? Infinity) - (previousOrder.get(b.selected) ?? Infinity) || (positions.get(groupKey(a.candidates[0])) ?? Infinity) - (positions.get(groupKey(b.candidates[0])) ?? Infinity))
  const used = new Set(rows.filter(row => row.matched || row.retained).flatMap(row => row.candidates.map(candidate => candidate.key)))
  const fuzzyRows: MatchRow[] = []
  // 使用原文字面文件名替换，NFKC 仅用于比较，不改写用户正文。
  for (const filename of explicitReferenceFilenames(searchableMappingBody(prompt))) {
    if (findReferenceFilenames(filename.text, candidates.map(candidate => filenameBinding(candidate))).length) continue
    const suggestion = referenceSuggestions({ name: filename.text, filenames: [filename.text], keys: [], start: filename.start }, candidates.filter(candidate => !used.has(candidate.key)))
    const identity = filename.text.normalize('NFKC').toLowerCase()
    const same = fuzzyRows.find(row => row.originalName?.normalize('NFKC').toLowerCase() === identity)
    if (same) { same.filenames!.push(filename.text); continue }
    fuzzyRows.push({ name: referenceName(filename.text), originalName: filename.text, filenames: [filename.text], candidates: suggestion.candidates,
      matched: true, retained: false, enabled: suggestion.candidates.some(candidate => !candidate.blocked), selected: '', fuzzy: true,
      reason: suggestion.candidates.length ? '名称相近，请核对图片后点选；不会自动采用' : '未找到图片，请手动选择或明确不引用' })
  }
  const suggested = new Set(fuzzyRows.flatMap(row => row.candidates.map(candidate => candidate.key)))
  return { targetId, prompt, available: candidates, rows: [...rows.filter(row => row.matched || row.retained), ...fuzzyRows, ...rows.filter(row => !row.matched && !row.retained && !row.candidates.some(candidate => suggested.has(candidate.key)))] }
}

export function applyReferenceMatch(graph: EditableGraph, plan: ReferenceMatchPlan, limits?: { model?: ApiVideoModel; imageMax?: number | ApiImageReferenceLimits }): EditableGraph {
  const target = graph.nodes.find(node => node.id === plan.targetId)
  if (!target || target.autoOutputFor || target.imageGeneration?.status === 'running') throw new Error('任务状态已变化，请关闭后重新匹配。')
  const pending = plan.rows.find(referenceRowPending)
  if (pending) throw new Error(`请为“${pending.name}”选择一张参考图，或明确选择“本条不引用图片”。`)
  const rows = plan.rows.filter(row => row.enabled && !row.skipped)
  if (!rows.length) return graph
  const latest = new Map(referenceCandidates(graph, target.id).map(candidate => [candidate.key, candidate]))
  const names = new Set<string>(), assets = new Set<string>()
  let next = graph
  const mappings: ReferenceMappingEntry[] = []
  const selectedImages: NodeAttachment[] = [], stagedImages: NodeAttachment[] = []
  for (const row of rows) {
    const name = referenceMappingName(row)
    if (!validReferenceMappingName(name)) throw new Error('请填写 1～80 字的对应名称，不含换行、等号、分号或花括号。')
    const key = name.normalize('NFKC').toLocaleLowerCase()
    if (names.has(key)) throw new Error(`“${name}”重复，请只保留一项或修改名称。`)
    names.add(key)
    const selected = row.candidates.find(candidate => candidate.key === row.selected)
    if (!selected) throw new Error(`请为“${name}”选择一张参考图。`)
    const fresh = selected.staged && !selected.sourceId ? selected : latest.get(selected.key)
    if (!fresh || fresh.assetId !== selected.assetId || fresh.title !== selected.title || fresh.fileName !== selected.fileName) throw new Error(`“${name}”的图片或名称已变化，请重新匹配并核对。`)
    if (fresh.blocked) throw new Error(fresh.blocked)
    if (assets.has(fresh.assetId)) throw new Error('同一张图片被选了多次，请只保留一个对应名称。')
    assets.add(fresh.assetId)
    if (row.stableKeys?.length && !row.stableKeys.includes(fresh.key) && !row.lookSiblings?.includes(fresh.key)) throw new Error('已有引用不能重新绑定，请先在正文中修正失效引用。')
    const attachment = fresh.staged ?? (fresh.sourceId ? currentImage(graph.nodes.find(node => node.id === fresh.sourceId)!)?.attachment : (target.role === 'image' ? target.image?.references : target.attachments)?.find(item => item.assetId === fresh.assetId))
    if (attachment) selectedImages.push(attachment)
    if (fresh.staged) stagedImages.push(fresh.staged)
    if (fresh.sourceId && !fresh.connected) {
      const result = connectCanvasNodes(next.nodes, next.edges, fresh.sourceId, target.id, 'right', 'left')
      if (!result.nodes || !result.edges) throw new Error(result.error)
      next = { ...next, nodes: result.nodes, edges: result.edges }
    }
    mappings.push({ name, token: filenameBinding(fresh).token })
  }
  const replacement = previewReferenceReplacement(plan)
  const prompt = referenceMappingPrompt(mappings, replacement.text, plan.prompt)
  // 换形象后旧图片若不再被正文引用、也不是首尾帧，就断开它，避免模型同时收到两套造型。
  const frames = new Set([target.video?.firstFrameAssetId, target.video?.lastFrameAssetId].filter(Boolean))
  const detach = rowRebinds(plan).flatMap(rebind => rebind.from.filter(key => key.startsWith('node:')).map(key => key.slice(5)))
    .filter(sourceId => {
      const source = graph.nodes.find(node => node.id === sourceId)
      const asset = source && currentImage(source)?.attachment.assetId
      return !stableTokenPattern(`node:${sourceId}`).test(prompt) && !(asset && frames.has(asset)) && graph.edges.some(edge => edge.from === sourceId && edge.to === target.id && edge.kind !== 'version')
    })
  // 所有校验在提交图之前完成，失败不留下部分连线或附件。
  const limitEdges = detach.length ? graph.edges.filter(edge => !(edge.to === target.id && detach.includes(edge.from) && edge.kind !== 'version')) : graph.edges
  if (limits && selectedImages.length && (target.role === 'image' || target.role === 'video')) mentionReferencePatch(target, graph.nodes, limitEdges, selectedImages, limits.model, limits.imageMax)
  if (stagedImages.length) {
    const own = target.role === 'image' ? target.image?.references ?? [] : target.attachments ?? []
    const items = [...new Map([...own, ...stagedImages].map(item => [item.assetId, item])).values()]
    next = { ...next, nodes: next.nodes.map(node => node.id !== target.id ? node : target.role === 'image' ? { ...node, image: { ...node.image, references: items } } : { ...node, attachments: items }) }
  }
  if (replacement.conflicts.length) throw new Error(`“${replacement.conflicts[0]}”对应多张参考图，请只勾选其中一项后重试。`)
  const lengthError = referenceMatchLengthError(prompt, target, limits?.model)
  if (lengthError) throw new Error(lengthError)
  const updated = next.nodes.find(node => node.id === target.id)!
  const patch: Partial<FlowNode> | null = target.role === 'image' ? { image: { ...updated.image, prompt } } : editableInputPatch(updated, hasTextUpstream(target.id, next.nodes, next.edges), prompt)
  if (!patch) throw new Error('当前任务的正文不可编辑。')
  next = { ...next, nodes: next.nodes.map(node => node.id === target.id ? { ...node, ...patch } : node) }
  for (const sourceId of detach) next = disconnectReferenceSource(next, target.id, sourceId)
  return next
}

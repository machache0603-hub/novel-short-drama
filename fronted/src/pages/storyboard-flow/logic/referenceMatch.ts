import type { EditableGraph } from './types'
import type { FlowNode } from './types'
import { currentImage } from './imageTask'
import { connectCanvasNodes } from './canvasConnections'
import { editableInputPatch, hasTextUpstream } from './taskInput'
import { explicitReferenceFilenames, findReferenceFilenames, replaceReferenceText, type ReferenceNameAnchor } from './referenceMatchText'
import { scriptReferences } from './referenceMatchScope'
import { referenceSuggestions } from './referenceMatchSuggestions'

export interface MatchCandidate { key: string; assetId: string; sourceId?: string; title: string; name: string; fileName: string; connected: boolean; blocked?: string; matchReason?: string }
export interface MatchRow { name: string; candidates: MatchCandidate[]; selected: string; enabled: boolean; matched: boolean; retained: boolean; filenames?: string[]; reason?: string; fuzzy?: boolean; originalName?: string; nameAnchors?: ReferenceNameAnchor[] }
export interface ReferenceMatchPlan { targetId: string; prompt: string; rows: MatchRow[]; structured?: boolean }

export function referenceName(title: string) {
  return title.trim().replace(/\.(png|jpe?g|webp|gif|avif)$/i, '').replace(/^(?:人物|角色|场景|道具|参考图)(?:\s*[:：_-]\s*|\s+)/, '').trim()
}

function bodyWithoutMapping(prompt: string) {
  const first = prompt.split('\n', 1)[0]
  // 只替换本功能生成的完整对应行；用户正文中的普通说明不动。
  return /^参考图对应：(?:\{\{(?:图片:[^{}]+|参考图:[^{}]+)\}\} [^，\r\n{}]+，)+$/.test(first) ? prompt.slice(first.length).replace(/^\n/, '') : prompt
}

function previousMappings(prompt: string) {
  if (bodyWithoutMapping(prompt) === prompt) return new Map<string, string>()
  const mappings = new Map<string, string>()
  for (const match of prompt.split('\n', 1)[0].matchAll(/\{\{(?:图片:([^:{}]+):[^{}]*|参考图:([^{}]+))\}\} ([^，\r\n{}]+)，/g)) {
    mappings.set(match[1] ? `node:${match[1]}` : `asset:${match[2]}`, match[3])
  }
  return mappings
}

function filenameBinding(candidate: MatchCandidate, name = candidate.name) {
  return { key: candidate.key, names: [name, candidate.name, candidate.title, candidate.fileName],
    token: candidate.sourceId ? `{{图片:${candidate.sourceId}:${candidate.title.replace(/[{}]/g, '') || '参考图'}}}` : `{{参考图:${candidate.assetId}}}` }
}

export function previewReferenceReplacement(plan: ReferenceMatchPlan) {
  const names: (ReferenceNameAnchor & { key: string; token: string })[] = []
  const bindings = plan.rows.filter(row => row.enabled).flatMap(row => {
    const candidate = row.candidates.find(item => item.key === row.selected)
    if (!candidate) return []
    const binding = filenameBinding(candidate, row.name)
    for (const anchor of row.nameAnchors ?? []) names.push({ ...anchor, key: binding.key, token: binding.token })
    return [{ ...binding, names: [...binding.names, ...row.filenames ?? []] }]
  })
  return replaceReferenceText(bodyWithoutMapping(plan.prompt), bindings, names)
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
    candidates.push({ key: `node:${source.id}`, assetId: image.attachment.assetId, sourceId: source.id, title: source.title, name: referenceName(source.title), fileName: image.attachment.name, connected, blocked })
  }
  return candidates
}

export function prepareReferenceMatch(graph: EditableGraph, targetId: string, prompt: string): ReferenceMatchPlan {
  const previous = previousMappings(prompt)
  const previousOrder = new Map([...previous.keys()].map((key, index) => [key, index]))
  const groups = new Map<string, MatchCandidate[]>()
  const candidates = referenceCandidates(graph, targetId)
  const scope = scriptReferences(bodyWithoutMapping(prompt))
  if (scope.structured) {
    const used = new Set<string>()
    const rows: MatchRow[] = scope.references.map(reference => {
      const suggestion = referenceSuggestions(reference, candidates)
      const choices = suggestion.candidates
      choices.forEach(candidate => used.add(candidate.key))
      const available = choices.filter(candidate => !candidate.blocked)
      const saved = suggestion.exact ? available.find(candidate => previous.has(candidate.key)) : undefined
      return { name: saved ? previous.get(saved.key)! : referenceName(reference.name) || choices[0]?.name || '参考图', candidates: choices,
        filenames: reference.filenames, nameAnchors: reference.nameAnchors, matched: true, retained: !!saved, enabled: available.length > 0,
        selected: saved?.key ?? (suggestion.exact && available.length === 1 ? available[0].key : ''),
        fuzzy: choices.length > 0 && !suggestion.exact, originalName: reference.filenames[0] || reference.name,
        reason: !choices.length ? '介绍中指定的参考图未找到，请核对图片名称' : !suggestion.exact ? '名称相近，请核对图片后点选；不会自动采用' : '已匹配介绍中指定的参考图' }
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
    return { targetId, prompt, rows, structured: true }
  }
  for (const candidate of candidates) {
    const key = candidate.name.normalize('NFKC').toLocaleLowerCase()
    groups.set(key, [...groups.get(key) ?? [], candidate])
  }
  const body = bodyWithoutMapping(prompt).normalize('NFKC').toLocaleLowerCase()
  const filenames = explicitReferenceFilenames(body)
  let searchable = body.replace(/\{\{[^{}]*\}\}|\b[a-z][a-z\d+.-]*:\/\/[^\s<>"“”]+/gi, match => ' '.repeat(match.length))
  for (const filename of filenames) searchable = searchable.slice(0, filename.start) + ' '.repeat(filename.end - filename.start) + searchable.slice(filename.end)
  const hits: { key: string; start: number; end: number }[] = []
  for (const key of groups.keys()) {
    // 普通短提示词仍可按名称匹配，但单字、纯数字不能从叙述或时间码里猜主体。
    if ([...key].length < 2 || /^\d+$/u.test(key)) continue
    let start = searchable.indexOf(key)
    while (start !== -1) {
      const end = start + key.length
      if (!(/[a-z0-9]/i.test(key[0]) && /[a-z0-9]/i.test(searchable[start - 1] ?? '')) && !(/[a-z0-9]/i.test(key.at(-1)!) && /[a-z0-9]/i.test(searchable[end] ?? ''))) hits.push({ key, start, end })
      start = searchable.indexOf(key, start + key.length)
    }
  }
  const positions = new Map<string, number>()
  let end = -1
  for (const hit of hits.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (hit.end <= end) continue
    end = hit.end
    if (!positions.has(hit.key)) positions.set(hit.key, hit.start)
  }
  const candidateGroups = new Map(candidates.map(candidate => [candidate.key, candidate.name.normalize('NFKC').toLocaleLowerCase()]))
  const fileHits = findReferenceFilenames(body, candidates.map(candidate => filenameBinding(candidate)))
  for (const hit of fileHits) {
    for (const candidateKey of hit.keys) {
      const key = candidateGroups.get(candidateKey)!
      positions.set(key, Math.min(positions.get(key) ?? Infinity, hit.start))
    }
  }
  const rows: MatchRow[] = [...groups].map(([key, candidates]) => {
    const matched = positions.has(key)
    const available = candidates.filter(candidate => !candidate.blocked)
    const saved = available.find(candidate => previous.has(candidate.key))
    return { name: saved ? previous.get(saved.key)! : candidates[0].name, candidates, matched, retained: !!saved, enabled: !!saved || matched && available.length > 0, selected: saved?.key ?? (available.length === 1 ? available[0].key : '') }
  }).sort((a, b) => Number(b.enabled) - Number(a.enabled) || (previousOrder.get(a.selected) ?? Infinity) - (previousOrder.get(b.selected) ?? Infinity) || (positions.get(a.candidates[0].name.normalize('NFKC').toLocaleLowerCase()) ?? Infinity) - (positions.get(b.candidates[0].name.normalize('NFKC').toLocaleLowerCase()) ?? Infinity))
  const used = new Set(rows.filter(row => row.matched || row.retained).flatMap(row => row.candidates.map(candidate => candidate.key)))
  const fuzzyRows: MatchRow[] = []
  // 使用原文字面文件名替换，NFKC 仅用于比较，不改写用户正文。
  for (const filename of explicitReferenceFilenames(bodyWithoutMapping(prompt))) {
    if (findReferenceFilenames(filename.text, candidates.map(candidate => filenameBinding(candidate))).length) continue
    const suggestion = referenceSuggestions({ name: filename.text, filenames: [filename.text], keys: [], start: filename.start }, candidates.filter(candidate => !used.has(candidate.key)))
    if (!suggestion.candidates.length) continue
    const identity = filename.text.normalize('NFKC').toLowerCase()
    const same = fuzzyRows.find(row => row.originalName?.normalize('NFKC').toLowerCase() === identity)
    if (same) { same.filenames!.push(filename.text); continue }
    fuzzyRows.push({ name: referenceName(filename.text), originalName: filename.text, filenames: [filename.text], candidates: suggestion.candidates,
      matched: true, retained: false, enabled: suggestion.candidates.some(candidate => !candidate.blocked), selected: '', fuzzy: true,
      reason: '名称相近，请核对图片后点选；不会自动采用' })
  }
  const suggested = new Set(fuzzyRows.flatMap(row => row.candidates.map(candidate => candidate.key)))
  return { targetId, prompt, rows: [...rows.filter(row => row.matched || row.retained), ...fuzzyRows, ...rows.filter(row => !row.matched && !row.retained && !row.candidates.some(candidate => suggested.has(candidate.key)))] }
}

export function applyReferenceMatch(graph: EditableGraph, plan: ReferenceMatchPlan): EditableGraph {
  const target = graph.nodes.find(node => node.id === plan.targetId)
  if (!target || target.autoOutputFor || target.imageGeneration?.status === 'running') throw new Error('任务状态已变化，请关闭后重新匹配。')
  const rows = plan.rows.filter(row => row.enabled)
  if (!rows.length) throw new Error('请至少勾选一项参考图。')
  const latest = new Map(referenceCandidates(graph, target.id).map(candidate => [candidate.key, candidate]))
  const names = new Set<string>(), assets = new Set<string>()
  let next = graph
  const mappings: string[] = []
  for (const row of rows) {
    const name = row.name.trim()
    if (!name || /[，\r\n{}]/.test(name) || name.length > 80) throw new Error('请填写 1～80 字的对应名称，不含换行、中文逗号或花括号。')
    const key = name.normalize('NFKC').toLocaleLowerCase()
    if (names.has(key)) throw new Error(`“${name}”重复，请只保留一项或修改名称。`)
    names.add(key)
    const selected = row.candidates.find(candidate => candidate.key === row.selected)
    if (!selected) throw new Error(`请为“${name}”选择一张参考图。`)
    const fresh = latest.get(selected.key)
    if (!fresh || fresh.assetId !== selected.assetId || fresh.title !== selected.title || fresh.fileName !== selected.fileName) throw new Error(`“${name}”的图片或名称已变化，请重新匹配并核对。`)
    if (fresh.blocked) throw new Error(fresh.blocked)
    if (assets.has(fresh.assetId)) throw new Error('同一张图片被选了多次，请只保留一个对应名称。')
    assets.add(fresh.assetId)
    if (fresh.sourceId && !fresh.connected) {
      const result = connectCanvasNodes(next.nodes, next.edges, fresh.sourceId, target.id, 'right', 'left')
      if (!result.nodes || !result.edges) throw new Error(result.error)
      next = { ...next, nodes: result.nodes, edges: result.edges }
    }
    mappings.push(`${filenameBinding(fresh).token} ${name}，`)
  }
  const replacement = previewReferenceReplacement(plan)
  if (replacement.conflicts.length) throw new Error(`“${replacement.conflicts[0]}”对应多张参考图，请只勾选其中一项后重试。`)
  const prompt = `参考图对应：${mappings.join('')}\n${replacement.text}`
  const updated = next.nodes.find(node => node.id === target.id)!
  const patch: Partial<FlowNode> | null = target.role === 'image' ? { image: { ...target.image, prompt } } : editableInputPatch(updated, hasTextUpstream(target.id, next.nodes, next.edges), prompt)
  if (!patch) throw new Error('当前任务的正文不可编辑。')
  return { ...next, nodes: next.nodes.map(node => node.id === target.id ? { ...node, ...patch } : node) }
}

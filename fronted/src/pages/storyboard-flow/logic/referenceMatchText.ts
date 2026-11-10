// 文件名替换与介绍名称后追加分开，按原文位置应用，保留普通叙述和已有引用。
export interface ReferenceFilenameBinding { key: string; names: string[]; token?: string }
export interface ReferenceFilenameHit { start: number; end: number; text: string; keys: string[] }
export interface ReferenceNameAnchor { start: number; end: number; text: string }
interface ReferenceNameBinding extends ReferenceNameAnchor { key: string; token: string }
interface ReferenceEdit { start: number; end: number; text: string; key: string; kind: 'filename' | 'name' }

const extension = /\.(?:png|jpe?g|webp|gif|avif)$/i
const filenameCharacter = /[\p{L}\p{N}\p{M}_·.\-\\/]/u
const protectedText = /\{\{[^{}]*\}\}|\b[a-z][a-z\d+.-]*:\/\/[^\s<>"“”]+/gi
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// 中文说明可以紧跟扩展名；带后缀的文件（如 .png.bak / .png备份.jpg）不能截成短名。
const filenameEnd = String.raw`(?=$|[^\p{L}\p{N}\p{M}_·.\-\\/]|(?=\p{Script=Han})(?![^\s，,。；;、！!？?：:）)“”"」』】{}]*\.[a-z]))`
const validFilenameEnd = new RegExp(`^${filenameEnd}`, 'iu')

export function maskReferenceText(text: string) {
  return text.replace(protectedText, value => ' '.repeat(value.length))
}

// 只对明确的图片文件名提出模糊候选；不把整段叙述或 URL 当作待匹配名称。
export function explicitReferenceFilenames(prompt: string) {
  const plain = maskReferenceText(prompt)
  const pattern = new RegExp(String.raw`(?:^|[:：；;，,、\s“"「『【])([^\r\n:：；;，,、。！!？?<>"“”「」『』【】{}]+?\.(?:png|jpe?g|webp|gif|avif))${filenameEnd}`, 'giu')
  return [...plain.matchAll(pattern)].map(match => {
    const text = match[1].trim()
    const start = match.index + match[0].lastIndexOf(text)
    return { text, start, end: start + text.length }
  })
}

export function findReferenceFilenames(prompt: string, bindings: ReferenceFilenameBinding[]): ReferenceFilenameHit[] {
  const aliases = new Map<string, Set<string>>()
  for (const binding of bindings) {
    for (const name of binding.names) {
      const stem = name.trim().replace(extension, '').toLowerCase()
      if (!stem || /[{}\r\n]/.test(stem)) continue
      const keys = aliases.get(stem) ?? new Set<string>()
      keys.add(binding.key)
      aliases.set(stem, keys)
    }
  }
  if (!aliases.size) return []
  const pattern = new RegExp(`(?:${[...aliases.keys()].sort((a, b) => b.length - a.length).map(escapePattern).join('|')})\\.(?:png|jpe?g|webp|gif|avif)`, 'giu')
  const hits: ReferenceFilenameHit[] = []
  function scan(start: number, end: number) {
    for (const match of prompt.slice(start, end).matchAll(pattern)) {
      const at = start + match.index, to = at + match[0].length
      if (filenameCharacter.test(prompt[at - 1] ?? '') || !validFilenameEnd.test(prompt.slice(to))) continue
      const keys = aliases.get(match[0].replace(extension, '').toLowerCase())
      if (keys) hits.push({ start: at, end: to, text: match[0], keys: [...keys] })
    }
  }
  let start = 0
  for (const match of prompt.matchAll(protectedText)) {
    scan(start, match.index)
    start = match.index + match[0].length
  }
  scan(start, prompt.length)
  return hits
}

export function replaceReferenceText(prompt: string, bindings: ReferenceFilenameBinding[], names: ReferenceNameBinding[] = []) {
  const tokens = new Map(bindings.map(binding => [binding.key, binding.token]))
  const hits = findReferenceFilenames(prompt, bindings)
  const conflicts = [...new Set(hits.filter(hit => hit.keys.length > 1).map(hit => hit.text))]
  const edits: ReferenceEdit[] = []
  for (const hit of hits) {
    const token = hit.keys.length === 1 ? tokens.get(hit.keys[0]) : undefined
    if (!token) continue
    edits.push({ start: hit.start, end: hit.end, text: token, key: hit.keys[0], kind: 'filename' })
  }
  const insertionAt = new Map<number, ReferenceEdit>()
  for (const name of names) {
    if (prompt.slice(name.start, name.end) !== name.text) throw new Error('介绍中的名称已变化，请重新匹配。')
    const previous = insertionAt.get(name.end)
    if (previous) {
      if (previous.key !== name.key) conflicts.push(name.text)
      continue
    }
    const edit: ReferenceEdit = { start: name.end, end: name.end, text: name.token, key: name.key, kind: 'name' }
    insertionAt.set(name.end, edit)
    edits.push(edit)
  }
  const counts = new Map<string, number>(), fileCounts = new Map<string, number>(), nameCounts = new Map<string, number>()
  const segments: { text: string; kind?: ReferenceEdit['kind'] }[] = []
  let start = 0, fileCount = 0, nameCount = 0
  for (const edit of edits.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (edit.start < start) throw new Error('参考图匹配位置有重叠，请重新核对。')
    segments.push({ text: prompt.slice(start, edit.start) }, { text: edit.text, kind: edit.kind })
    start = edit.end
    counts.set(edit.key, (counts.get(edit.key) ?? 0) + 1)
    const kindCounts = edit.kind === 'filename' ? fileCounts : nameCounts
    kindCounts.set(edit.key, (kindCounts.get(edit.key) ?? 0) + 1)
    if (edit.kind === 'filename') fileCount++; else nameCount++
  }
  segments.push({ text: prompt.slice(start) })
  return { text: segments.map(segment => segment.text).join(''), count: edits.length, counts, fileCount, nameCount, fileCounts, nameCounts, segments, conflicts }
}

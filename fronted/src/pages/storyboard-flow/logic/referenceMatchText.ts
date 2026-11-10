// 文件名替换与普通名称匹配分开：只替换带图片扩展名的完整片段，保留人物叙述和已有引用。
export interface ReferenceFilenameBinding { key: string; names: string[]; token?: string }
export interface ReferenceFilenameHit { start: number; end: number; text: string; keys: string[] }

const extension = /\.(?:png|jpe?g|webp|gif|avif)$/i
const filenameCharacter = /[\p{L}\p{N}\p{M}_·.\-\\/]/u
const protectedText = /\{\{[^{}]*\}\}|\b[a-z][a-z\d+.-]*:\/\/[^\s<>"“”]+/gi
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 只对明确的图片文件名提出模糊候选；不把整段叙述或 URL 当作待匹配名称。
export function explicitReferenceFilenames(prompt: string) {
  const plain = prompt.replace(protectedText, value => ' '.repeat(value.length))
  return [...plain.matchAll(/(?:^|[:：；;，,、\s“"「『【])([^\r\n:：；;，,、。！!？?<>"“”「」『』【】{}]+?\.(?:png|jpe?g|webp|gif|avif))(?=$|[\s，,。；;、！!？?）)“”"」』】])/giu)].map(match => {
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
      if (filenameCharacter.test(prompt[at - 1] ?? '') || filenameCharacter.test(prompt[to] ?? '')) continue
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

export function replaceReferenceFilenames(prompt: string, bindings: ReferenceFilenameBinding[]) {
  const tokens = new Map(bindings.map(binding => [binding.key, binding.token]))
  const hits = findReferenceFilenames(prompt, bindings)
  const conflicts = [...new Set(hits.filter(hit => hit.keys.length > 1).map(hit => hit.text))]
  const counts = new Map<string, number>()
  let text = '', start = 0, count = 0
  for (const hit of hits) {
    const token = hit.keys.length === 1 ? tokens.get(hit.keys[0]) : undefined
    if (!token) continue
    text += prompt.slice(start, hit.start) + token
    start = hit.end
    count++
    counts.set(hit.keys[0], (counts.get(hit.keys[0]) ?? 0) + 1)
  }
  return { text: text + prompt.slice(start), count, counts, conflicts }
}

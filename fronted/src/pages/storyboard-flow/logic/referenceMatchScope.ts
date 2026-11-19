import { explicitReferenceFilenames, maskReferenceText, type ReferenceNameAnchor } from './referenceMatchText'

export type ReferenceSubjectKind = 'person' | 'scene' | 'prop'
// text 是该主体的完整介绍条目（含跨行续写），用于判断正文写明的形象。
export interface ScriptReference { name: string; filenames: string[]; keys: string[]; kind: ReferenceSubjectKind; start: number; text?: string; nameAnchors?: ReferenceNameAnchor[]; manualOnly?: boolean; basis?: string }
interface Section { title: string; text: string; start: number; kind?: ReferenceSubjectKind }

export function referenceSubjectKind(value: string): ReferenceSubjectKind | undefined {
  if (/^(?:人物|角色)(?:\s|[:：_-])/u.test(value)) return 'person'
  if (/^(?:场景|地点)(?:\s|[:：_-])/u.test(value)) return 'scene'
  if (/^(?:道具|物品)(?:\s|[:：_-])/u.test(value)) return 'prop'
}

interface KindCandidate { title: string; fileName: string; kind?: ReferenceSubjectKind }
// 画布图片的手动分类优先，其次沿用标题/文件名前缀；不从图片内容或提示词猜类别。
export function candidateKind(candidate: KindCandidate) {
  return candidate.kind ?? referenceSubjectKind(candidate.title) ?? referenceSubjectKind(candidate.fileName)
}

// 「张三（冬装）」「木屋(夜)」去掉末尾括号后的主体名，用于和图片主体比较。
export function referenceBaseStem(value: string) {
  return referenceStem(value).replace(/\s*\([^()]*\)$/u, '').trim()
}

export function referenceStem(value: string) {
  return value.normalize('NFKC').trim().replace(/\.(?:png|jpe?g|webp|gif|avif)$/i, '')
    .replace(/^(?:人物|角色|场景|地点|道具|物品|参考图)(?:\s*[:：_-]\s*|\s+)/u, '').trim().toLowerCase()
}

function sectionKind(title: string): ReferenceSubjectKind | undefined {
  if (/^(?:角色|人物)(?:介绍|设定|参考(?:图)?|列表|清单)$/u.test(title)) return 'person'
  if (/^场景(?:介绍|设定|参考(?:图)?|列表|清单)$/u.test(title)) return 'scene'
  if (/^(?:道具|物品)(?:介绍|设定|参考(?:图)?|列表|清单)$/u.test(title)) return 'prop'
}

// 仅把行首章节标题作为边界，镜头正文里的括号说明不扩大参考区间。
function sectionsIn(prompt: string): Section[] {
  const headings = [...prompt.matchAll(/^[\t ]*(?:#{1,6}\s*)?(?:【([^】\r\n]+)】|\[([^\]\r\n]+)\])[^\S\r\n]*[:：]?/gm)]
  return headings.map((heading, i) => {
    const title = (heading[1] ?? heading[2]).trim()
    const start = heading.index + heading[0].length
    return { title, start, text: prompt.slice(start, headings[i + 1]?.index ?? prompt.length), kind: sectionKind(title) }
  })
}

function entryName(line: string) {
  // 引用内部有冒号；等长遮盖后再找介绍字段，保持原文的插入位置。
  const match = /^([\t ]*(?:[-*•][\t ]*|\d+[.、)][\t ]*)?)([^:：\r\n]+?)\s*[:：]/u.exec(maskReferenceText(line))
  if (!match) return undefined
  const name = match[2].replace(/\s*[（(][^()（）]*[）)]\s*$/u, '').trim()
  if (!name || /^(?:独立造型参考|造型|外观|服饰|服装|体型|年龄|性格|动作|声音|音效|时间|参考|视角|说明|状态|场景\/状态|环境与光照|空间锚点)/u.test(name)) return undefined
  const start = match[1].length + match[2].indexOf(name)
  const voiceOnly = /^(?:旁白|画外音|解说|解说词)$/u.test(name) || /[（(][^()（）]*(?:仅声音|仅有声音|仅声|只闻其声|不出镜|画外音)[^()（）]*[）)]/u.test(match[2])
  return { name, start, end: start + name.length, voiceOnly }
}

// “格式化”会在分号后换行。姓名、文字依据与造型参考仍属于同一条介绍，
// 不能把姓名行与后续参考行各自当成一个主体，也不能丢失群像的文字依据。
function entriesIn(section: Section) {
  const entries: { text: string; start: number }[] = []
  let offset = section.start
  let current: { text: string; start: number } | undefined
  for (const line of section.text.split('\n')) {
    const start = offset; offset += line.length + 1
    const named = section.kind !== 'scene' && !!entryName(line)
    if (current && !named) current.text += '\n' + line
    else if (line.trim()) {
      const entry = { text: line, start }
      entries.push(entry)
      current = named ? entry : undefined
    }
  }
  return entries
}

function referenceKeys(line: string) {
  return [...line.matchAll(/\{\{(?:图片[:：]([^:：{}]+)[:：][^{}]*|参考图[:：]([^{}]+))\}\}/g)]
    .map(match => match[1] ? `node:${match[1].trim()}` : `asset:${match[2].trim()}`)
}

export function scriptReferences(prompt: string) {
  const sections = sectionsIn(prompt)
  const structured = sections.some(section => section.kind)
  const references: ScriptReference[] = []
  const seen = new Map<string, ScriptReference>()
  for (const section of sections) {
    if (!section.kind) continue
    for (const { text: line, start } of entriesIn(section)) {
      if (!line.trim() || /^(?:(?:本单元|本段|本镜头|本场景)\s*)?(?:无须|无需|不需要|没有|不使用|不采用|无)(?:单独)?(?:介绍|提供|添加|使用)?(?:的)?(?:道具|物品|参考图|图片)/u.test(line.trim())) continue
      const heading = entryName(line)
      if (section.kind === 'person' && heading?.voiceOnly) continue
      const filenames = explicitReferenceFilenames(line).map(hit => hit.text), keys = referenceKeys(line)
      // 群像仍是待核对的主体；文字依据只用于推荐，不能据此自动选某个成员。
      const basis = /(?:造型依据|文字(?:群像)?(?:依据|描述|参考))\s*[:：]\s*([^，,。；;\r\n]+)/u.exec(line)?.[1]?.trim()
      const manualOnly = !filenames.length && !keys.length && (!!basis || /群像|仅(?:用|使用)?文字/u.test(line))
      const explicit = /(?:独立造型参考|造型参考|参考图|图片参考|四视图对应|场景参考|道具参考)\s*[:：]\s*([^，,。；;\r\n]+)/u.exec(line)
      const namedScene = /^(?:\s*[-*•]\s*)?\s*(?:场景\/状态|场景名称|场景名|场景|地点)\s*[:：]\s*([^，,。；;\r\n]+)/u.exec(maskReferenceText(line))
      const name = section.kind === 'scene' ? namedScene?.[1]?.trim() ?? '' : heading?.name ?? ''
      // 场景已有明确图片/引用时，不再用泛化空间名增加另一个候选。
      if (!filenames.length && !keys.length && section.kind === 'scene' && /\.(?:png|jpe?g|webp|gif|avif)\b|\{\{(?:图片|参考图)[:：]/iu.test(section.text)) continue
      const values = filenames.length ? filenames.map(filename => ({ name: filename.replace(/\.(?:png|jpe?g|webp|gif|avif)$/i, ''), filenames: [filename], keys: [] as string[] }))
        : keys.length ? [{ name, filenames: [], keys }]
          : explicit || name ? [{ name: (explicit?.[1] ?? name).trim(), filenames: [], keys: [] as string[] }] : []
      for (const value of values) {
        if (!value.name && !value.keys.length) continue
        const identity = `${section.kind}:${value.keys.join(',') || referenceStem(value.name)}`
        const anchor = !filenames.length && !keys.length && name
          ? section.kind === 'scene' && namedScene
            ? { start: start + namedScene[0].lastIndexOf(name), end: start + namedScene[0].lastIndexOf(name) + name.length, text: name }
            : heading ? { start: start + heading.start, end: start + heading.end, text: heading.name } : undefined
          : undefined
        const previous = seen.get(identity)
        if (previous) {
          if (anchor) previous.nameAnchors = [...previous.nameAnchors ?? [], anchor]
          continue
        }
        const reference = { ...value, kind: section.kind, start, text: line, nameAnchors: anchor ? [anchor] : undefined, manualOnly, basis }
        seen.set(identity, reference)
        references.push(reference)
      }
    }
  }
  return { structured, references }
}

export function referenceCandidateScore(reference: Omit<ScriptReference, 'kind'> & { kind?: ReferenceSubjectKind }, candidate: KindCandidate & { key: string; name: string; subject?: string }) {
  if (reference.keys.includes(candidate.key)) return 3
  if (reference.keys.length) return 0
  const kind = candidateKind(candidate)
  if (kind && reference.kind && kind !== reference.kind) return 0
  const wanted = referenceStem(reference.name)
  const aliases = [candidate.title, candidate.fileName, candidate.name].map(referenceStem).filter(Boolean)
  if (aliases.includes(wanted)) return 3
  // 同一主体的多个形象都算名称一致，由形象规则决定预选哪一张。
  if (candidate.subject && [wanted, referenceBaseStem(reference.name)].includes(referenceStem(candidate.subject))) return 3
  // 同名场景的日夜等版本只作为待核对候选，绝不按普通子串自动选中。
  return reference.kind === 'scene' && reference.filenames.length && aliases.some(alias => wanted.startsWith(alias) && /^[_·\-（(]/u.test(wanted.slice(alias.length))) ? 1 : 0
}

export type ReferenceSubjectKind = 'person' | 'scene' | 'prop'
export interface ScriptReference { name: string; filenames: string[]; keys: string[]; kind: ReferenceSubjectKind; start: number }
interface Section { title: string; text: string; start: number; kind?: ReferenceSubjectKind }

export function referenceSubjectKind(value: string): ReferenceSubjectKind | undefined {
  if (/^(?:人物|角色)(?:\s|[:：_-])/u.test(value)) return 'person'
  if (/^(?:场景|地点)(?:\s|[:：_-])/u.test(value)) return 'scene'
  if (/^(?:道具|物品)(?:\s|[:：_-])/u.test(value)) return 'prop'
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
  const match = /^\s*(?:[-*•]\s*|\d+[.、)]\s*)?([^:：\r\n]+?)\s*[:：]/u.exec(line)
  if (!match) return ''
  const name = match[1].replace(/\s*[（(][^()（）]*[）)]\s*$/u, '').trim()
  return /^(?:独立造型参考|造型|外观|服饰|服装|体型|年龄|性格|动作|声音|音效|时间|参考|视角|说明|状态|场景\/状态|环境与光照|空间锚点)/u.test(name) ? '' : name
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

// 分隔符以脚本字段为准，允许文件名内部空格与括号；不读取网址或已绑定引用里的显示文件名。
function filenamesIn(line: string) {
  const plain = line.replace(/\{\{[^{}]*\}\}|\b[a-z][a-z\d+.-]*:\/\/[^\s<>"“”]+/gi, '')
  return [...plain.matchAll(/(?:^|[:：；;，,、\s“"「『【])([^\r\n:：；;，,、。！!？?<>"“”「」『』【】{}]+?\.(?:png|jpe?g|webp|gif|avif))(?=$|[\s，,。；;、！!？?）)“”"」』】])/giu)]
    .map(match => match[1].trim())
}

export function scriptReferences(prompt: string) {
  const sections = sectionsIn(prompt)
  const structured = sections.some(section => section.kind)
  const references: ScriptReference[] = []
  const seen = new Set<string>()
  for (const section of sections) {
    if (!section.kind) continue
    for (const { text: line, start } of entriesIn(section)) {
      if (!line.trim() || /^(?:(?:本单元|本段|本镜头|本场景)\s*)?(?:无须|无需|不需要|没有|不使用|不采用|无)(?:单独)?(?:介绍|提供|添加|使用)?(?:的)?(?:道具|物品|参考图|图片)/u.test(line.trim())) continue
      const filenames = filenamesIn(line), keys = referenceKeys(line)
      // 背景群像的文字依据不是一张待挂载的参考图。
      if (!filenames.length && !keys.length && /(?:文字(?:群像)?(?:依据|描述|参考)|仅(?:用|使用)?文字|造型依据[:：])/u.test(line)) continue
      const explicit = /(?:独立造型参考|造型参考|参考图|图片参考|四视图对应|场景参考|道具参考)\s*[:：]\s*([^，,。；;\r\n]+)/u.exec(line)
      const namedScene = /^(?:\s*[-*•]\s*)?\s*(?:场景\/状态|场景名称|场景名|场景|地点)\s*[:：]\s*([^，,。；;\r\n]+)/u.exec(line)
      const name = section.kind === 'scene' ? namedScene?.[1]?.trim() ?? '' : entryName(line)
      // 场景已有明确图片/引用时，不再用泛化空间名增加另一个候选。
      if (!filenames.length && !keys.length && section.kind === 'scene' && /\.(?:png|jpe?g|webp|gif|avif)\b|\{\{(?:图片|参考图)[:：]/iu.test(section.text)) continue
      const values = filenames.length ? filenames.map(filename => ({ name: filename.replace(/\.(?:png|jpe?g|webp|gif|avif)$/i, ''), filenames: [filename], keys: [] as string[] }))
        : keys.length ? [{ name, filenames: [], keys }]
          : explicit || name ? [{ name: (explicit?.[1] ?? name).trim(), filenames: [], keys: [] as string[] }] : []
      for (const value of values) {
        if (!value.name && !value.keys.length) continue
        const identity = `${section.kind}:${value.keys.join(',') || referenceStem(value.name)}`
        if (seen.has(identity)) continue
        seen.add(identity)
        references.push({ ...value, kind: section.kind, start })
      }
    }
  }
  return { structured, references }
}

export function referenceCandidateScore(reference: Omit<ScriptReference, 'kind'> & { kind?: ReferenceSubjectKind }, candidate: { key: string; title: string; fileName: string; name: string }) {
  if (reference.keys.includes(candidate.key)) return 3
  if (reference.keys.length) return 0
  const kind = referenceSubjectKind(candidate.title) ?? referenceSubjectKind(candidate.fileName)
  if (kind && reference.kind && kind !== reference.kind) return 0
  const wanted = referenceStem(reference.name)
  const aliases = [candidate.title, candidate.fileName, candidate.name].map(referenceStem).filter(Boolean)
  if (aliases.includes(wanted)) return 3
  // 同名场景的日夜等版本只作为待核对候选，绝不按普通子串自动选中。
  return reference.kind === 'scene' && reference.filenames.length && aliases.some(alias => wanted.startsWith(alias) && /^[_·\-（(]/u.test(wanted.slice(alias.length))) ? 1 : 0
}

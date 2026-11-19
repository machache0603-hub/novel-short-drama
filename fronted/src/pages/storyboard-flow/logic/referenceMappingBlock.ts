import type { ReferenceSubjectKind } from './referenceMatchScope'

export type ReferenceMappingKind = ReferenceSubjectKind | 'other'
export interface PreviousReferenceMapping { name: string; kind?: ReferenceMappingKind }
export interface ReferenceMappingEntry { name: string; token: string }

// 2026-11-19 起只生成一行对应说明：`参考图：张三（冬装）={{图片:…}}；林岩={{参考图:…}}`，
// 不分组、不加说明括号和结尾句。旧分组块（2026-11-16）与旧单行只识别、在再次确认时升级。
export const REFERENCE_MAPPING_LINE_HEADER = '参考图：'
export const REFERENCE_MAPPING_SEPARATOR = '；'
export const REFERENCE_KIND_LABELS: { kind: ReferenceMappingKind; label: string }[] = [
  { kind: 'person', label: '人物' }, { kind: 'scene', label: '场景' }, { kind: 'prop', label: '道具' }, { kind: 'other', label: '其他' },
]

export const LEGACY_MAPPING_HEADER = '【参考图对应】'
const LEGACY_MAPPING_GROUPS = [
  { kind: 'person', label: '人物', description: '只参考面部、发型和服装，不使用图片背景' },
  { kind: 'scene', label: '场景', description: '只参考空间结构、材质与光线，不使用图中人物' },
  { kind: 'prop', label: '道具', description: '只参考形状、材质与颜色' },
  { kind: 'other', label: '其他参考', description: '' },
] as const
export const LEGACY_MAPPING_END = '保持以上人物、场景与道具的外观与对应参考图一致；参考图中的文字、拼版边框与标注不入画。'

const token = String.raw`\{\{(?:图片:([^:{}\r\n]+):[^{}\r\n]*|参考图:([^{}\r\n]+))\}\}`

// 新格式以分号分隔各项，因此名称同时禁止分号；旧分组块的名称规则保持原样，只用于识别。
export function validReferenceMappingName(name: string) {
  return !!name && name === name.trim() && name.length <= 80 && !/[=；\r\n{}]/.test(name)
}
function legacyMappingName(name: string) {
  return !!name && name === name.trim() && name.length <= 80 && !/[=\r\n{}]/.test(name)
}

// 第一行以「参考图：」开头且含 `={{` 时视为本功能生成（或用户改过）的对应行；
// 连同其后最多一个空行保留原始字节，格式化和文件名替换都不改动这一行。
function lineMappingPrefix(prompt: string) {
  const line = prompt.split(/\r?\n/, 1)[0]
  if (!line.startsWith(REFERENCE_MAPPING_LINE_HEADER) || !line.includes('={{')) return undefined
  const separator = /^(?:\r?\n){1,2}/.exec(prompt.slice(line.length))?.[0] ?? ''
  const length = line.length + separator.length
  return { block: line, prefix: prompt.slice(0, length), body: prompt.slice(length), length, legacy: false }
}

function legacyMappingPrefix(prompt: string) {
  if (prompt.split(/\r?\n/, 1)[0] !== LEGACY_MAPPING_HEADER) return undefined
  const separator = /\r?\n\r?\n/.exec(prompt)
  const block = separator ? prompt.slice(0, separator.index) : prompt
  const length = separator ? separator.index + separator[0].length : prompt.length
  return { block, prefix: prompt.slice(0, length), body: prompt.slice(length), length, legacy: true }
}

export function referenceMappingPrefix(prompt: string) {
  return lineMappingPrefix(prompt) ?? legacyMappingPrefix(prompt)
}

function parseMappingLine(prefix: NonNullable<ReturnType<typeof lineMappingPrefix>>) {
  const entry = new RegExp(`([^=\\r\\n{}；]+)=(${token})(${REFERENCE_MAPPING_SEPARATOR}|$)`, 'y')
  const mappings = new Map<string, PreviousReferenceMapping>()
  entry.lastIndex = REFERENCE_MAPPING_LINE_HEADER.length
  for (;;) {
    const match = entry.exec(prefix.block)
    if (!match || !validReferenceMappingName(match[1])) return undefined
    const key = match[3] ? `node:${match[3]}` : `asset:${match[4]}`
    if (mappings.has(key)) return undefined
    mappings.set(key, { name: match[1] })
    if (!match[5]) return entry.lastIndex === prefix.block.length ? { ...prefix, mappings } : undefined
  }
}

function parseLegacyBlock(prefix: NonNullable<ReturnType<typeof legacyMappingPrefix>>) {
  const lines = prefix.block.split(/\r?\n/)
  if (lines.at(-1) !== LEGACY_MAPPING_END) return undefined
  const mappings = new Map<string, PreviousReferenceMapping>()
  let groupIndex = -1, groupSize = 0
  for (const line of lines.slice(1, -1)) {
    const nextGroup = LEGACY_MAPPING_GROUPS.findIndex(group => line === `${group.label}：`)
    if (nextGroup >= 0) {
      if (nextGroup <= groupIndex || groupIndex >= 0 && !groupSize) return undefined
      groupIndex = nextGroup; groupSize = 0
      continue
    }
    const group = LEGACY_MAPPING_GROUPS[groupIndex]
    const match = new RegExp(`^([^=\\r\\n{}]+) = (${token})(.*)$`).exec(line)
    if (!group || !match || !legacyMappingName(match[1]) || match[5] !== (group.description ? `（${group.description}）` : '')) return undefined
    const key = match[3] ? `node:${match[3]}` : `asset:${match[4]}`
    if (mappings.has(key)) return undefined
    mappings.set(key, { name: match[1], kind: group.kind })
    groupSize++
  }
  return mappings.size && groupSize ? { ...prefix, mappings } : undefined
}

// 完整符合语法的新对应行或旧分组块；用户改过的整块不提取对应，也不局部改写。
export function parseReferenceMappingBlock(prompt: string) {
  const line = lineMappingPrefix(prompt)
  if (line) return parseMappingLine(line)
  const legacy = legacyMappingPrefix(prompt)
  return legacy ? parseLegacyBlock(legacy) : undefined
}

export function referenceMappingLine(entries: ReferenceMappingEntry[]) {
  if (!entries.length) return ''
  return REFERENCE_MAPPING_LINE_HEADER + entries.map(entry => `${entry.name}=${entry.token}`).join(REFERENCE_MAPPING_SEPARATOR)
}

export function referenceMappingPrompt(entries: ReferenceMappingEntry[], body: string, previousPrompt: string) {
  const line = referenceMappingLine(entries)
  if (!line) return body
  const previous = parseReferenceMappingBlock(previousPrompt)
  if (previous && !previous.legacy && previous.block === line && (previous.prefix !== previous.block || !body)) return previous.prefix + body
  const newline = previous?.block.includes('\r\n') || body.includes('\r\n') ? '\r\n' : '\n'
  return line + (body ? newline + newline + body : '')
}

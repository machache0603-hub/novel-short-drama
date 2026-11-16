import type { ReferenceSubjectKind } from './referenceMatchScope'

export type ReferenceMappingKind = ReferenceSubjectKind | 'other'
export interface PreviousReferenceMapping { name: string; kind?: ReferenceMappingKind }
export interface ReferenceMappingEntry { name: string; token: string; kind: ReferenceMappingKind }

export const REFERENCE_MAPPING_HEADER = '【参考图对应】'
export const REFERENCE_MAPPING_GROUPS = [
  { kind: 'person', label: '人物', description: '只参考面部、发型和服装，不使用图片背景' },
  { kind: 'scene', label: '场景', description: '只参考空间结构、材质与光线，不使用图中人物' },
  { kind: 'prop', label: '道具', description: '只参考形状、材质与颜色' },
  { kind: 'other', label: '其他参考', description: '' },
] as const
export const REFERENCE_MAPPING_END = '保持以上人物、场景与道具的外观与对应参考图一致；参考图中的文字、拼版边框与标注不入画。'

export function validReferenceMappingName(name: string) {
  return !!name && name === name.trim() && name.length <= 80 && !/[=\r\n{}]/.test(name)
}

// 连同分隔空行保留原始字节；无效/手动编辑的块也可据此保护，不能局部改写。
export function referenceMappingPrefix(prompt: string) {
  if (prompt.split(/\r?\n/, 1)[0] !== REFERENCE_MAPPING_HEADER) return undefined
  const separator = /\r?\n\r?\n/.exec(prompt)
  const block = separator ? prompt.slice(0, separator.index) : prompt
  const length = separator ? separator.index + separator[0].length : prompt.length
  return { block, prefix: prompt.slice(0, length), body: prompt.slice(length), length }
}

export function parseReferenceMappingBlock(prompt: string) {
  const prefix = referenceMappingPrefix(prompt)
  if (!prefix) return undefined
  const lines = prefix.block.split(/\r?\n/)
  if (lines.at(-1) !== REFERENCE_MAPPING_END) return undefined
  const mappings = new Map<string, PreviousReferenceMapping>()
  let groupIndex = -1, groupSize = 0
  for (const line of lines.slice(1, -1)) {
    const nextGroup = REFERENCE_MAPPING_GROUPS.findIndex(group => line === `${group.label}：`)
    if (nextGroup >= 0) {
      if (nextGroup <= groupIndex || groupIndex >= 0 && !groupSize) return undefined
      groupIndex = nextGroup; groupSize = 0
      continue
    }
    const group = REFERENCE_MAPPING_GROUPS[groupIndex]
    const match = /^([^=\r\n{}]+) = (\{\{(?:图片:([^:{}\r\n]+):[^{}\r\n]*|参考图:([^{}\r\n]+))\}\})(.*)$/.exec(line)
    if (!group || !match || !validReferenceMappingName(match[1]) || match[5] !== (group.description ? `（${group.description}）` : '')) return undefined
    const key = match[3] ? `node:${match[3]}` : `asset:${match[4]}`
    if (mappings.has(key)) return undefined
    mappings.set(key, { name: match[1], kind: group.kind })
    groupSize++
  }
  return mappings.size && groupSize ? { ...prefix, mappings } : undefined
}

export function referenceMappingBlock(entries: ReferenceMappingEntry[]) {
  if (!entries.length) return ''
  const lines: string[] = [REFERENCE_MAPPING_HEADER]
  for (const group of REFERENCE_MAPPING_GROUPS) {
    const rows = entries.filter(entry => entry.kind === group.kind)
    if (!rows.length) continue
    lines.push(`${group.label}：`, ...rows.map(entry => `${entry.name} = ${entry.token}${group.description ? `（${group.description}）` : ''}`))
  }
  return [...lines, REFERENCE_MAPPING_END].join('\n')
}

export function referenceMappingPrompt(entries: ReferenceMappingEntry[], body: string, previousPrompt: string) {
  const block = referenceMappingBlock(entries)
  if (!block) return body
  const previous = parseReferenceMappingBlock(previousPrompt)
  if (previous && previous.block.replace(/\r\n/g, '\n') === block) return previous.prefix + body
  const newline = previous?.block.includes('\r\n') ? '\r\n' : '\n'
  return block.replace(/\n/g, newline) + (body ? newline + newline + body : '')
}

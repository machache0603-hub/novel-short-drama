import type { FlowNode, MemoryEntry } from './types'

export type MemoryFilter = 'all' | 'effective' | 'empty'
export type MemoryPanelTab = 'entries' | 'context' | 'parameters'

export const MEMORY_FILTER_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'effective', label: '有效' },
  { value: 'empty', label: '空内容' },
]

// 与后端 memoryContext 的共享记忆段保持一致；不是完整请求或历史调用快照。
export function buildMemoryContext(memory: MemoryEntry[]): string {
  if (!memory.length) return ''
  return '[共享记忆池](所有任务共用的既定设定,输出必须与之保持一致)\n'
    + memory.map((entry) => `- ${entry.key}:${entry.value}\n`).join('')
}

export function memoryCharacterCount(value: string): number { return Array.from(value).length }

function memoryTime(value: string) {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime())) return { text: '时间未知', dateTime: undefined }
  return { text: date.toLocaleString('zh-CN', { hour12: false }), dateTime: date.toISOString() }
}

export function buildMemoryPool(memory: MemoryEntry[], nodes: FlowNode[]) {
  const readers = new Map<string, string[]>()
  const writers = new Map<string, string[]>()
  let readerCount = 0
  let writerCount = 0
  for (const node of nodes) {
    if (node.reads?.length) readerCount++
    if (node.writes?.length) writerCount++
    for (const [keys, index] of [[node.reads, readers], [node.writes, writers]] as const) {
      for (const key of new Set(keys ?? [])) index.set(key, [...(index.get(key) ?? []), node.title])
    }
  }
  const entries = memory.map((entry) => ({
    ...entry,
    effective: Boolean(entry.key.trim() && entry.value.trim()),
    characters: memoryCharacterCount(entry.value),
    time: memoryTime(entry.updatedAt),
    // readBy 是写入时的声明快照，不是实际读取记录；这里使用当前工作流配置。
    readers: readers.get(entry.key) ?? [],
    writers: writers.get(entry.key) ?? [],
  }))
  const keys = new Set(memory.map((entry) => entry.key))
  const missingKeys = [...readers.keys()].filter((key) => !keys.has(key))
  const context = buildMemoryContext(memory)
  const latest = memory.map((entry) => entry.updatedAt).filter((value) => Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
  return {
    entries, context, missingKeys, readerCount, writerCount,
    total: entries.length,
    effective: entries.filter((entry) => entry.effective).length,
    contextCharacters: memoryCharacterCount(context),
    updated: latest ? memoryTime(latest).text : '暂无更新',
  }
}

export function filterMemoryEntries(entries: ReturnType<typeof buildMemoryPool>['entries'], query: string, filter: MemoryFilter) {
  const needle = query.trim().toLocaleLowerCase()
  return entries.filter((entry) => {
    if (filter === 'effective' && !entry.effective) return false
    if (filter === 'empty' && entry.effective) return false
    return !needle || [entry.key, entry.value, entry.by, ...entry.readers, ...entry.writers]
      .some((value) => value.toLocaleLowerCase().includes(needle))
  })
}

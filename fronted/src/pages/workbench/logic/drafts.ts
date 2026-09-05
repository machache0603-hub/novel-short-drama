// 未保存内容的本地草稿备份(localStorage),用于意外刷新后的恢复。
import type { SourceKind } from './types'

interface DraftRecord {
  html: string
  savedAt: number
}

function keyOf(source: SourceKind, path: string): string {
  return `mojian-draft:${source}:${path}`
}

export function saveDraft(source: SourceKind, path: string, html: string) {
  try {
    const record: DraftRecord = { html, savedAt: Date.now() }
    localStorage.setItem(keyOf(source, path), JSON.stringify(record))
  } catch {
    // 存储满等异常直接忽略,草稿只是尽力而为的兜底
  }
}

export function loadDraft(source: SourceKind, path: string): string | null {
  try {
    const raw = localStorage.getItem(keyOf(source, path))
    if (raw === null) return null
    const record = JSON.parse(raw) as DraftRecord
    return typeof record.html === 'string' ? record.html : null
  } catch {
    return null
  }
}

export function clearDraft(source: SourceKind, path: string) {
  try {
    localStorage.removeItem(keyOf(source, path))
  } catch {
    // 忽略
  }
}

export function moveDraft(source: SourceKind, from: string, to: string) {
  const html = loadDraft(source, from)
  if (html !== null) {
    clearDraft(source, from)
    saveDraft(source, to, html)
  }
}

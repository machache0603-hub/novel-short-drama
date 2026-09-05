// 正文标记(写到哪儿了):每个文件各自最多一个,互不影响——
// 在文件 A 打标记不会抹掉文件 B 的标记;同一文件里换位置打,旧标记自动消失。
//
// 标记不写进文件:它只是 DOM 上的 data-mark 属性 + localStorage 里按文件键控的记录。
// 正文进缓存、存盘前都会被剥掉(stripMarkHtml),免得在用户的文稿里留下标记痕迹。
import type { SourceKind } from './types'

const LEGACY_MARK_KEY = 'mojian-mark'
const MARKS_KEY = 'mojian-marks'
const MARK_ATTR = 'data-mark'
const TEXT_LIMIT = 18

export interface MarkRef {
  source: SourceKind
  path: string
  name: string // 文件名,状态栏展示用
  block: number // 标记所在块在正文中的序号(载入内容后按它复原)
  text: string // 该块开头的几个字,便于识别
}

// 服务器/远程键仍为 `${source}:${path}`；本地文件键额外带稳定的根目录作用域，
// 避免不同本地目录中的同名相对路径互相覆盖标记。
export function markStorageKey(source: SourceKind, path: string, localScope = ''): string {
  if (source === 'local' && localScope) return `local@${localScope}:${path}`
  return `${source}:${path}`
}

export function loadMarks(): Record<string, MarkRef> {
  try {
    const raw = localStorage.getItem(MARKS_KEY)
    if (raw) return JSON.parse(raw) as Record<string, MarkRef>
    // 旧版全局单标记迁移成映射里的一条
    const legacy = localStorage.getItem(LEGACY_MARK_KEY)
    if (legacy) {
      const m = JSON.parse(legacy) as MarkRef
      const map = { [`${m.source}|${m.path}`]: m }
      localStorage.setItem(MARKS_KEY, JSON.stringify(map))
      localStorage.removeItem(LEGACY_MARK_KEY)
      return map
    }
  } catch {
    // 解析失败按无标记处理
  }
  return {}
}

// 首次升级时，将未区分根目录的旧本地标记归入当前已打开目录。
// 同时兼容最旧版使用的 `local|path` 键。
export function scopeLegacyLocalMarks(
  marks: Record<string, MarkRef>,
  localScope: string,
): { marks: Record<string, MarkRef>; changed: boolean } {
  if (!localScope) return { marks, changed: false }
  const next = { ...marks }
  let changed = false
  for (const [key, mark] of Object.entries(marks)) {
    if (mark.source !== 'local' || key.startsWith('local@')) continue
    if (!key.startsWith('local:') && !key.startsWith('local|')) continue
    const scopedKey = markStorageKey('local', mark.path, localScope)
    if (!next[scopedKey]) next[scopedKey] = mark
    delete next[key]
    changed = true
  }
  return { marks: next, changed }
}

export function saveMarks(map: Record<string, MarkRef>) {
  try {
    localStorage.setItem(MARKS_KEY, JSON.stringify(map))
  } catch {
    // 存储不可用时标记只在本次会话有效
  }
}

// blocksOf 正文的顶层块(段落、标题、引用……),标记只打在顶层块上;
// 虚拟化文档的占位条不算正文块
export function blocksOf(editor: HTMLElement): HTMLElement[] {
  return [...editor.children].filter(
    (n): n is HTMLElement => n instanceof HTMLElement && !n.hasAttribute('data-vspacer'),
  )
}

// markedBlock 当前正文里被标记的块;顺带清理复制粘贴带出来的重复标记(只留第一个)
export function markedBlock(editor: HTMLElement): HTMLElement | null {
  const hits = editor.querySelectorAll<HTMLElement>(`[${MARK_ATTR}]`)
  hits.forEach((b, i) => i > 0 && b.removeAttribute(MARK_ATTR))
  return hits[0] ?? null
}

export function clearMarkIn(editor: HTMLElement) {
  editor.querySelectorAll(`[${MARK_ATTR}]`).forEach((b) => b.removeAttribute(MARK_ATTR))
}

// setMarkOn 把标记移到 block 上(旧标记同时消失)
export function setMarkOn(editor: HTMLElement, block: HTMLElement) {
  clearMarkIn(editor)
  block.setAttribute(MARK_ATTR, '1')
}

// applyMark 按序号复原标记(切换标签、刷新页面后用),块已不存在则返回 null
export function applyMark(editor: HTMLElement, block: number): HTMLElement | null {
  clearMarkIn(editor)
  const target = blocksOf(editor)[block]
  if (!target) return null
  target.setAttribute(MARK_ATTR, '1')
  return target
}

export function markTextOf(block: HTMLElement): string {
  const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return '(空段落)'
  return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text
}

// stripMarkHtml 去掉正文 HTML 里的标记属性(入缓存与存盘前都要过一道)
export function stripMarkHtml(html: string): string {
  if (!html.includes(MARK_ATTR)) return html
  const tmp = document.createElement('div')
  tmp.innerHTML = html
  tmp.querySelectorAll(`[${MARK_ATTR}]`).forEach((b) => b.removeAttribute(MARK_ATTR))
  return tmp.innerHTML
}

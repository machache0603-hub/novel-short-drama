// 文件来源抽象:本地目录(File System Access API)与服务器目录实现同一套接口,
// 页面逻辑只依赖 FileProvider,不感知具体来源。
import type { SearchHit, Snippet, SourceKind, TreeNode } from './types'

export interface FileProvider {
  kind: SourceKind
  rootName: string
  tree(): Promise<TreeNode[]>
  read(path: string): Promise<string>
  // 可选的轻量版本号。本地目录用 size + lastModified 实现，
  // 轮询时先比版本，避免每 2 秒重读并解析所有大文件。
  revision?(path: string): Promise<string>
  write(path: string, content: string): Promise<void>
  create(path: string, isDir: boolean): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  search(query: string): Promise<SearchHit[]>
}

// 允许在线编辑的文件类型,与后端 workspace 模块保持一致。
export const EDITABLE_EXTS = ['.md', '.txt', '.html', '.json']

// 以纯文本(代码)模式编辑的类型:逐行对应编辑器块、等宽显示、不做富文本处理。
export const CODE_EXTS = ['.json']

export function isEditableFile(name: string): boolean {
  const lower = name.toLowerCase()
  return EDITABLE_EXTS.some((ext) => lower.endsWith(ext))
}

export function isCodeFile(name: string): boolean {
  const lower = name.toLowerCase()
  return CODE_EXTS.some((ext) => lower.endsWith(ext))
}

export function isMarkdownFile(name: string): boolean {
  return name.toLowerCase().endsWith('.md')
}

export function parentDir(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? '' : path.slice(0, i)
}

export function baseName(path: string): string {
  const i = path.lastIndexOf('/')
  return i < 0 ? path : path.slice(i + 1)
}

export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name
}

// 文件树统一排序:目录在前、文件在后,名称按中文拼音 + 数字自然序
// (第2章 < 第10章,2.txt < 10.txt)。所有来源(本地/服务器/远程)共用。
const treeCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function sortTree(nodes: TreeNode[]): TreeNode[] {
  const sorted = [...nodes].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return treeCollator.compare(a.name, b.name)
  })
  return sorted.map((n) => (n.type === 'dir' && n.children ? { ...n, children: sortTree(n.children) } : n))
}

// makeSnippets 从纯文本中提取关键词的上下文片段(命中词前后各截一小段)。
export function makeSnippets(text: string, query: string, limit = 4): Snippet[] {
  const snippets: Snippet[] = []
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  let idx = 0
  while (snippets.length < limit) {
    idx = lower.indexOf(q, idx)
    if (idx < 0) break
    const start = Math.max(0, idx - 14)
    const end = Math.min(text.length, idx + query.length + 30)
    snippets.push({
      before: (start > 0 ? '…' : '') + text.slice(start, idx),
      match: text.slice(idx, idx + query.length),
      after: text.slice(idx + query.length, end) + (end < text.length ? '…' : ''),
    })
    idx += query.length
  }
  return snippets
}

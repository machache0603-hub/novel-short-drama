// assets 页面的公共类型定义。
import type { ApiDirNode, AssetKind } from '../../../api/asset'

export type SourceKind = 'server' | 'local' | 'remote'
// gallery = 「查看全部/大图」:当前目录资产每行 6 列大图一页展示
export type ViewMode = 'grid' | 'list' | 'gallery'

export type DirNode = ApiDirNode

// 页面内统一的资产条目:url 为预览/下载地址(服务器=raw 接口,本地=objectURL)
export interface AssetItem {
  id: string
  name: string
  path: string
  dir: string
  kind: AssetKind
  mime: string
  size: number
  tags: string[]
  updatedAt: string
  url: string
}

export interface TagCount {
  tag: string
  count: number
}

export const KIND_TEXT: Record<string, string> = {
  img: '图片',
  audio: '音频',
  video: '视频',
  doc: '文件',
}

// fmtSize 字节数 → 人类可读大小。
export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

// fmtTime RFC3339 → MM-DD HH:mm。
export function fmtTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const p = (x: number) => String(x).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

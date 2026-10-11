// asset 模块接口封装,对应后端 /api/assets/*。
import { request } from './http'
import { adminViewAPIPath } from '../utils/adminView'

export type AssetKind = 'img' | 'audio' | 'video' | 'doc'

export interface ApiAsset {
  id: string
  name: string
  path: string
  dir: string
  kind: AssetKind
  mime: string
  size: number
  tags: string[]
  updatedAt: string
}

export interface ApiDirNode {
  name: string
  path: string
  count: number
  children: ApiDirNode[]
}

export interface ApiTagCount {
  tag: string
  count: number
}

export function fetchAssetTree() {
  return request<ApiDirNode[]>('/api/assets/tree')
}

export function listAssets(params: { dir?: string; kind?: string; tag?: string; q?: string }) {
  const qs = new URLSearchParams()
  if (params.dir) qs.set('dir', params.dir)
  if (params.kind) qs.set('kind', params.kind)
  if (params.tag) qs.set('tag', params.tag)
  if (params.q) qs.set('q', params.q)
  return request<ApiAsset[]>(`/api/assets?${qs.toString()}`)
}

export function fetchAssetTags() {
  return request<ApiTagCount[]>('/api/assets/tags')
}

export function createAssetDir(path: string) {
  return request<null>('/api/assets/dirs', { method: 'POST', body: JSON.stringify({ path }) })
}

export function renameAssetDir(path: string, name: string) {
  return request<{ path: string }>('/api/assets/dirs', {
    method: 'PUT',
    body: JSON.stringify({ path, name }),
  })
}

export function deleteAssetDir(path: string) {
  return request<null>(`/api/assets/dirs?path=${encodeURIComponent(path)}`, { method: 'DELETE' })
}

// 上传:files 与 rels 一一对应,rel 为相对目标目录的路径(文件夹上传时携带层级)。
// conflict 为同名冲突策略:缺省「就地覆盖更新」(资产库重传语义);
// 'rename' 加序号新建,绝不改动已有资产(锦囊添加形象等纯新增场景)。
// 两种策略下同名同内容都直接复用已有资产(名字不变、不重复存储)。
export function uploadAssets(dir: string, files: File[], rels: string[], conflict?: 'rename') {
  const form = new FormData()
  form.set('dir', dir)
  if (conflict) form.set('conflict', conflict)
  files.forEach((f, i) => {
    form.append('files', f)
    form.append('paths', rels[i] ?? f.name)
  })
  return request<ApiAsset[]>('/api/assets/upload', { method: 'POST', body: form })
}

export function updateAsset(id: string, body: { name: string; tags: string[] }) {
  return request<ApiAsset>(`/api/assets/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

// 复制(粘贴):dir 为目标目录,空串表示与源文件同目录;文件名保留,冲突才加序号
export function copyAsset(id: string, dir: string) {
  return request<ApiAsset>(`/api/assets/${encodeURIComponent(id)}/copy`, {
    method: 'POST',
    body: JSON.stringify({ dir }),
  })
}

// 移动:保留原文件名,目标目录已有同名才加序号
export function moveAsset(id: string, dir: string) {
  return request<ApiAsset>(`/api/assets/${encodeURIComponent(id)}/move`, {
    method: 'POST',
    body: JSON.stringify({ dir }),
  })
}

// 手动排序:ids 为目录下按新顺序排列的全部资产 id
export function reorderAssets(dir: string, ids: string[]) {
  return request<null>('/api/assets/reorder', { method: 'POST', body: JSON.stringify({ dir, ids }) })
}

export function deleteAsset(id: string) {
  return request<null>(`/api/assets/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function assetRawUrl(id: string): string {
	return adminViewAPIPath(`/api/assets/${encodeURIComponent(id)}/raw`)
}

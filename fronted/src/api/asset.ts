// asset 模块接口封装,对应后端 /api/assets/*。
import { request } from './http'
import { adminViewAPIPath, isAdminView } from '../utils/adminView'
import { mediaCacheSessionReady } from '../utils/mediaCache'

export type AssetKind = 'img' | 'audio' | 'video' | 'doc'

export interface AssetDownloadState { assetId: string; version: string; status: 'saved' | 'browser'; at: string }
export function fetchAssetDownloadStates(signal?: AbortSignal) {
  return request<AssetDownloadState[]>('/api/assets/download-states', { signal })
}
export function markAssetDownloaded(assetId: string, version: string, status: AssetDownloadState['status']) {
  return request<AssetDownloadState>(`/api/assets/${encodeURIComponent(assetId)}/download-state`, { method: 'PUT', signal: AbortSignal.timeout(10000), body: JSON.stringify({ version, status }) })
}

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
  previewVersion?: string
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

export function fetchAssetTree(signal?: AbortSignal) {
  return request<ApiDirNode[]>('/api/assets/tree', { signal })
}

export interface ApiAssetPage { items: ApiAsset[]; total: number; next: string }

export function listAssetPage(params: { dir: string; kind: string; q: string; after?: string }, signal: AbortSignal) {
  const qs = new URLSearchParams({ ...params, limit: '40' })
  return request<ApiAssetPage>(`/api/assets?${qs}`, { signal })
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
export function uploadAssets(dir: string, files: File[], rels: string[], conflict?: 'rename', signal?: AbortSignal) {
  const form = new FormData()
  form.set('dir', dir)
  if (conflict) form.set('conflict', conflict)
  files.forEach((f, i) => {
    form.append('files', f)
    form.append('paths', rels[i] ?? f.name)
  })
  return request<ApiAsset[]>('/api/assets/upload', { method: 'POST', body: form, signal })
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

// 画布和编辑器缩略图共用稳定的预览地址；原图查看、下载与模型素材读取独立处理。
export function assetPreviewUrl(id: string, size: 256 | 512 | 1024 | 2048 = 512): string {
  return adminViewAPIPath(`/api/assets/${encodeURIComponent(id)}/preview?size=${size}`)
}

export async function fetchAssetPreview(url: string, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted()
  const worker = navigator.serviceWorker?.controller
  const consumer = worker && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : undefined
  const cancel = () => { try { if(consumer) worker?.postMessage({type:'cancel-preview',consumer}) } catch { /* worker was replaced */ } }
  signal.addEventListener('abort',cancel,{once:true})
  try {
    const response = await fetch(url, { credentials: 'include', signal, redirect: 'error', headers: { ...(consumer ? {'X-Media-Consumer':consumer} : {}), ...(!mediaCacheSessionReady() ? {'X-Media-Bypass':'1'} : {}) } })
    if (!response.ok || !response.headers.get('Content-Type')?.startsWith('image/')) {
      await response.body?.cancel()
      throw Object.assign(new Error('缩略图加载失败'), { status: response.status })
    }
    return await response.blob()
  } finally {
    signal.removeEventListener('abort',cancel)
  }
}

export function assetDownloadUrl(id: string, filename: string): string {
  return `${assetRawUrl(id)}?${new URLSearchParams({ download: '1', filename })}`
}

// Check authorization/type before browser download. Admin view permits only
// GET, so retain its one-byte probe; normal downloads need only HEAD headers.
export async function prepareAssetDownload(id: string, signal: AbortSignal, expected: { mime?: string; name?: string; kind?: string } = {}): Promise<string> {
  const adminView = isAdminView()
  const response = await fetch(assetRawUrl(id), {
    method: adminView ? 'GET' : 'HEAD', credentials: 'include', redirect: 'error', cache: 'no-store', signal, headers: { 'X-Media-Bypass': '1', ...(adminView ? { Range: 'bytes=0-0' } : {}) },
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(response.status === 401 || response.status === 403 ? '无权读取此文件，请重新登录后重试' : `文件读取失败（HTTP ${response.status}）`)
  }
  const receivedType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
  const expectedHtml = /^(text\/html|application\/xhtml\+xml)$/i.test(expected.mime?.split(';')[0].trim() ?? '') || /\.(html?|xhtml)$/i.test(expected.name ?? '')
  const expectedBinary = /^(image|video|audio)\//i.test(expected.mime ?? '') || ['img', 'image', 'video', 'audio'].includes(expected.kind ?? '') || /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|svg|mp4|webm|mov|mkv|mp3|wav|ogg|m4a|aac|flac|pdf)$/i.test(expected.name ?? '') || expected.mime === 'application/pdf'
  if ((/^(text\/html|application\/xhtml\+xml)$/.test(receivedType) && !expectedHtml) || (expectedBinary && /application\/(?:[a-z0-9.-]+\+)?json/.test(receivedType))) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('文件服务返回了错误页面，请重试')
  }
  await response.body?.cancel().catch(() => undefined)
  return response.headers.get('X-Asset-Version') ?? ''
}

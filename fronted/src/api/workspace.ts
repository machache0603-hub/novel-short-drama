// workspace 模块接口封装,对应后端 /api/workspace/*。
import { request } from './http'

export interface ApiTreeNode {
  type: 'file' | 'dir'
  name: string
  path: string
  children?: ApiTreeNode[]
}

export interface ApiFile {
  path: string
  name: string
  content: string
}

export interface ApiSearchMatch {
  line: number
  text: string
}

export interface ApiSearchResult {
  path: string
  name: string
  matches: ApiSearchMatch[]
}

export function fetchTree() {
  return request<ApiTreeNode[]>('/api/workspace/tree')
}

export function fetchFile(path: string) {
  return request<ApiFile>(`/api/workspace/file?path=${encodeURIComponent(path)}`)
}

export function saveFile(path: string, content: string) {
  return request<null>('/api/workspace/file', {
    method: 'PUT',
    body: JSON.stringify({ path, content }),
  })
}

export function createEntry(path: string, isDir: boolean) {
  return request<null>('/api/workspace/entries', {
    method: 'POST',
    body: JSON.stringify({ path, isDir }),
  })
}

export function deleteEntry(path: string) {
  return request<null>(`/api/workspace/entries?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
  })
}

export function renameEntry(from: string, to: string) {
  return request<null>('/api/workspace/entries/rename', {
    method: 'POST',
    body: JSON.stringify({ from, to }),
  })
}

export function searchFiles(q: string) {
  return request<ApiSearchResult[]>(`/api/workspace/search?q=${encodeURIComponent(q)}`)
}

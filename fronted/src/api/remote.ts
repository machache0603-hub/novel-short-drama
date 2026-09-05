// remote 模块接口封装,对应后端 /api/remote/*(SSH/SFTP 接入远程 Linux 服务器)。
// 会话 id 存 sessionStorage(关标签即失效),每次请求经 X-Remote-Session 头携带。
import { request } from './http'

const SID_KEY = 'mojian-remote-sid'

export interface RemoteSession {
  id: string
  server: string
  user: string
  root: string
}

export interface RemoteEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  updatedAt: string
}

export interface RemoteSearchHit {
  path: string
  name: string
  matches: string[]
}

export interface RemoteConnectReq {
  host: string
  port: number
  user: string
  password?: string
  privateKey?: string
}

export function getRemoteSid(): string {
  return sessionStorage.getItem(SID_KEY) ?? ''
}

export function setRemoteSid(sid: string) {
  if (sid) sessionStorage.setItem(SID_KEY, sid)
  else sessionStorage.removeItem(SID_KEY)
}

function sidHeaders(): Record<string, string> {
  const sid = getRemoteSid()
  return sid ? { 'X-Remote-Session': sid } : {}
}

export async function connectRemote(req: RemoteConnectReq) {
  const s = await request<RemoteSession>('/api/remote/connect', {
    method: 'POST',
    body: JSON.stringify(req),
  })
  setRemoteSid(s.id)
  return s
}

// remoteStatus 探活:会话已失效时后端返回 null(不是错误),这里顺手清掉本地失效的会话 id
export async function remoteStatus(): Promise<RemoteSession | null> {
  const s = await request<RemoteSession | null>('/api/remote/status', { headers: sidHeaders() })
  if (!s) setRemoteSid('')
  return s
}

export async function disconnectRemote() {
  try {
    await request<null>('/api/remote/disconnect', { method: 'POST', headers: sidHeaders() })
  } finally {
    setRemoteSid('')
  }
}

export function remoteList(dir: string) {
  return request<RemoteEntry[]>(`/api/remote/list?dir=${encodeURIComponent(dir)}`, { headers: sidHeaders() })
}

export function remoteRead(path: string) {
  return request<{ path: string; content: string }>(`/api/remote/file?path=${encodeURIComponent(path)}`, {
    headers: sidHeaders(),
  })
}

export function remoteWrite(path: string, content: string) {
  return request<null>('/api/remote/file', {
    method: 'PUT',
    headers: sidHeaders(),
    body: JSON.stringify({ path, content }),
  })
}

export function remoteMkdir(path: string) {
  return request<null>('/api/remote/mkdir', {
    method: 'POST',
    headers: sidHeaders(),
    body: JSON.stringify({ path }),
  })
}

export function remoteRename(from: string, to: string) {
  return request<null>('/api/remote/rename', {
    method: 'POST',
    headers: sidHeaders(),
    body: JSON.stringify({ from, to }),
  })
}

export function remoteCopy(from: string, toDir: string) {
  return request<RemoteEntry>('/api/remote/copy', {
    method: 'POST',
    headers: sidHeaders(),
    body: JSON.stringify({ from, toDir }),
  })
}

export function remoteRemove(path: string) {
  return request<null>(`/api/remote/entry?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
    headers: sidHeaders(),
  })
}

export function remoteUpload(dir: string, files: File[], rels: string[]) {
  const form = new FormData()
  form.set('dir', dir)
  files.forEach((f, i) => {
    form.append('files', f)
    form.append('paths', rels[i] ?? f.name)
  })
  return request<RemoteEntry[]>('/api/remote/upload', {
    method: 'POST',
    headers: sidHeaders(),
    body: form,
  })
}

export function remoteSearch(root: string, q: string) {
  return request<RemoteSearchHit[]>(
    `/api/remote/search?root=${encodeURIComponent(root)}&q=${encodeURIComponent(q)}`,
    { headers: sidHeaders() },
  )
}

// remoteRawUrl 远程文件的原始内容地址(带会话 id,供 <img>/<video> 直接引用)
export function remoteRawUrl(path: string): string {
  return `/api/remote/raw?path=${encodeURIComponent(path)}&sid=${encodeURIComponent(getRemoteSid())}`
}

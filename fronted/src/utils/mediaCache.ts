import { isAdminView } from './adminView'

let ready: Promise<boolean> | undefined
let ownerId: number | undefined
let sessionReady = false
export function mediaCacheSessionReady() { return sessionReady }
export function startMediaCache(owner: number): Promise<boolean> {
  ownerId = owner
  sessionReady = false
  if (!('serviceWorker' in navigator) || !window.isSecureContext || isAdminView()) return Promise.resolve(false)
  if (!ready) ready = (async () => {
    await navigator.serviceWorker.register('/media-cache-worker.js', { type: 'module', updateViaCache: 'none' })
    if (!navigator.serviceWorker.controller) await new Promise<void>(resolve => {
      const done = () => { navigator.serviceWorker.removeEventListener('controllerchange', done); clearTimeout(timer); resolve() }
      const timer = setTimeout(done, 3000)
      navigator.serviceWorker.addEventListener('controllerchange', done)
    })
    return !!navigator.serviceWorker.controller
  })().catch(() => { ready = undefined; return false })
  return ready.then(async supported => {
    if (!supported && navigator.serviceWorker.controller) supported = true
    if (!supported) { ready = undefined;return false }
    if (ownerId !== owner) return false
    await mediaCacheCommand('session', { owner })
    if (ownerId === owner) sessionReady = true
    return ownerId === owner
  }).catch(() => false)
}
export function endMediaCache(owner: number) {
  ownerId = undefined
  sessionReady = false
  void mediaCacheCommand('logout', { owner }).catch(() => {})
}
export function mediaCacheOwner() { return ownerId }
export function releaseMediaCacheOwner() { ownerId = undefined;sessionReady = false }
export async function mediaCacheCommand<T = boolean>(type: string, values: Record<string, unknown> = {}): Promise<T> {
  if (!navigator.serviceWorker?.controller) throw new Error('本地缓存暂不可用，请刷新页面后重试')
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => { channel.port1.close(); reject(new Error('本地文件处理超时，请稍后重试')) }, type === 'bind' ? 180000 : 20000)
    channel.port1.onmessage = event => { clearTimeout(timer);channel.port1.close(); if(event.data.ok) resolve(event.data.data as T);else reject(new Error(event.data.error)) }
    navigator.serviceWorker.controller!.postMessage({ type,...values }, [channel.port2])
  })
}
export async function rememberSavedMedia(assetId: string, handle: FileSystemFileHandle, response: Response) {
  if (isAdminView()) return false
  try { return await mediaCacheCommand('bind', { assetId, handle, version: response.headers.get('X-Asset-Version'), sha256: response.headers.get('X-Asset-SHA256') }) }
  catch { return false }
}

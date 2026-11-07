const DB = 'mojian-media-v1'
export const DEFAULT_LIMIT = 256 * 1024 * 1024
let database
function open() {
  if (!database) {
    const pending = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1)
      let settled = false
      const fail = error => { if (!settled) { settled = true;clearTimeout(timer);reject(error) } }
      const timer = setTimeout(() => fail(new Error('缓存暂不可用')), 5000)
      r.onupgradeneeded = () => {
        for (const name of ['previews', 'files']) {
          if (r.result.objectStoreNames.contains(name)) continue
          const s = r.result.createObjectStore(name, { keyPath: 'key' })
          s.createIndex('owner', 'owner')
        }
      }
      r.onsuccess = () => {
        if (settled) { r.result.close();return }
        settled = true;clearTimeout(timer)
        const reset = () => { r.result.close();if (database === pending) database = undefined }
        r.result.onversionchange = reset;r.result.onclose = reset
        resolve(r.result)
      }
      r.onerror = () => fail(r.error)
      r.onblocked = () => fail(new Error('缓存正在更新'))
    })
    database = pending
    void pending.catch(() => { if (database === pending) database = undefined })
  }
  return database
}
async function transaction(store, mode, operation) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    let result
    const timer = setTimeout(() => { try { tx.abort() } catch { /* already closed */ } reject(new Error('缓存读取超时')) }, 5000)
    tx.oncomplete = () => { clearTimeout(timer);resolve(result) }
    tx.onerror = tx.onabort = () => { clearTimeout(timer);reject(tx.error || new Error('缓存操作已中止')) }
    try { operation(tx.objectStore(store), value => { result = value }) }
    catch(error) { clearTimeout(timer);try { tx.abort() } catch { /* already closed */ } reject(error) }
  })
}
export function read(store, key) {
  return transaction(store, 'readonly', (s, done) => { const r = s.get(key);r.onsuccess = () => done(r.result) })
}
export function write(store, value) { return transaction(store, 'readwrite', s => s.put(value)) }
export function remove(store, key) { return transaction(store, 'readwrite', s => s.delete(key)) }
// Compare and delete atomically: an old check cannot erase a newer binding.
export function removeMatching(store, key, property, value) {
  return transaction(store, 'readwrite', s => {
    const r = s.get(key)
    r.onsuccess = () => { if (r.result && r.result[property] === value) s.delete(key) }
  })
}
// Blob values remain lazy; counting/eviction never reads their bytes.
export function entries(store, owner) {
  return transaction(store, 'readonly', (s, done) => {
    const result = [], r = owner === undefined ? s.openCursor() : s.index('owner').openCursor(IDBKeyRange.only(owner))
    r.onsuccess = () => {
      const c = r.result
      if (!c) { done(result);return }
      const { key, owner, size, used } = c.value
      result.push({ key, owner, size: Number.isFinite(size) && size > 0 ? size : 0, used: Number.isFinite(used) ? used : 0 });c.continue()
    }
  })
}
export function clearOwner(store, owner) {
  if (!Number.isSafeInteger(owner) || owner <= 0) return Promise.reject(new Error('账号不可用'))
  return transaction(store, 'readwrite', s => {
    const r = s.index('owner').openKeyCursor(IDBKeyRange.only(owner))
    r.onsuccess = () => { const c = r.result;if (c) { s.delete(c.primaryKey);c.continue() } }
  })
}
export async function limitBytes() {
  try {
    const { quota = DEFAULT_LIMIT * 10, usage = 0 } = await navigator.storage.estimate()
    if (!Number.isFinite(quota) || !Number.isFinite(usage)) return DEFAULT_LIMIT
    return Math.max(0, Math.min(DEFAULT_LIMIT, Math.floor(quota * .15), Math.floor((quota - usage) * .5)))
  } catch { return DEFAULT_LIMIT }
}
export async function trim(extra = 0) {
  const limit = await limitBytes(), list = (await entries('previews')).sort((a,b) => a.used - b.used)
  let total = list.reduce((n,x) => n+x.size, 0)
  for (const item of list) {
    if (total + extra <= limit) break
    await remove('previews', item.key); total -= item.size
  }
  return extra <= limit
}
export const mediaKey = (owner, id, version) => JSON.stringify([owner, id, version])

const DB = 'mojian-media-v1'
export const DEFAULT_LIMIT = 256 * 1024 * 1024
let database
function open() {
  if (!database) database = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => {
      for (const name of ['previews', 'files']) {
        const s = r.result.createObjectStore(name, { keyPath: 'key' })
        s.createIndex('owner', 'owner')
      }
    }
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); database = undefined }; resolve(r.result) }
    r.onerror = () => { database = undefined; reject(r.error) }
    r.onblocked = () => reject(new Error('缓存正在更新'))
  })
  return database
}
export async function read(store, key) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).get(key)
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error)
  })
}
export async function write(store, value) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value)
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error)
  })
}
export async function remove(store, key) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key)
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error)
  })
}
// A cursor avoids loading every preview Blob into memory just to count or evict.
export async function entries(store, owner) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const result = [], s = db.transaction(store).objectStore(store)
    const r = owner === undefined ? s.openCursor() : s.index('owner').openCursor(IDBKeyRange.only(owner))
    r.onsuccess = () => {
      const c = r.result
      if (!c) { resolve(result); return }
      const { key, owner, size, used } = c.value
      result.push({ key, owner, size: size || 0, used: used || 0 }); c.continue()
    }
    r.onerror = () => reject(r.error)
  })
}
export async function clearOwner(store, owner) {
  for (const item of await entries(store, owner)) await remove(store, item.key)
}
export async function limitBytes() {
  try {
    const { quota = DEFAULT_LIMIT * 10, usage = 0 } = await navigator.storage.estimate()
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

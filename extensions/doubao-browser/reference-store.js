// One current reference, in the extension origin. No credentials in IndexedDB.
export function referenceStore() {
  const database = new Promise((resolve, reject) => {
    const request = indexedDB.open('mojian-reference-transfer', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('preparation_storage'))
  })
  async function transaction(mode, action) {
    const db = await database
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', mode), request = action(tx.objectStore('files'))
      tx.oncomplete = () => resolve(request?.result)
      tx.onabort = tx.onerror = () => reject(new Error('preparation_storage'))
    })
  }
  return {
    get: () => transaction('readonly', store => store.get('current')),
    put: value => transaction('readwrite', store => store.put(value, 'current')),
    clear: () => transaction('readwrite', store => store.clear()),
  }
}

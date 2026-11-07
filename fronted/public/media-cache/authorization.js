// Short-lived batching only: never persist or reuse an authorization decision
// across requests/reloads. Even a local file needs a current authorized asset.
const batches = new Map()
export async function jsonRequest(url, signal) {
  let r
  try { r = await fetch(url, { credentials:'include', cache:'no-store', redirect:'error', signal }) }
  catch { throw Object.assign(new Error('素材核验暂不可用'),{unavailable:true}) }
  if(r.status===404 || r.status>=500) throw Object.assign(new Error('素材核验暂不可用'),{unavailable:true})
  const body = await r.json()
  if (!r.ok || body.code !== 0) throw new Error('素材不可访问')
  return body.data
}
export function authorize(base, id) {
  return new Promise((resolve,reject) => {
    let batch = batches.get(base)
    if (!batch) { batch = []; batches.set(base,batch); setTimeout(() => flush(base,batch), 8) }
    batch.push({ id,resolve,reject })
  })
}
async function flush(base, batch) {
  batches.delete(base)
  const ids = [...new Set(batch.map(x=>x.id))]
  for(let i=0;i<ids.length;i+=100) {
    const group = ids.slice(i,i+100), selected = batch.filter(x=>group.includes(x.id))
    try {
      const manifest = await jsonRequest(`${base}/media-manifest?ids=${group.map(encodeURIComponent).join(',')}`, AbortSignal.timeout(15000))
      const assets = new Map(manifest.assets.map(x=>[x.id,x]))
      for(const request of selected) {
        const asset = assets.get(request.id)
        if(asset && asset.version && manifest.ownerId) request.resolve({ ...asset, owner:manifest.ownerId })
        else request.reject(new Error('素材不可访问'))
      }
    } catch(error) { for(const request of selected) request.reject(error) }
  }
}

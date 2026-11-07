import { read, write, remove, removeMatching, entries, trim, clearOwner, limitBytes, mediaKey } from './media-cache/storage.js'
import { authorize, jsonRequest } from './media-cache/authorization.js'
import { LoadQueue } from './media-cache/queue.js'
import { PreviewConsumers } from './media-cache/consumers.js'
import { bindFile, localFile, fileResponse } from './media-cache/local-files.js'
const previews = new LoadQueue(4, { video: 1 }), epochs = new Map()
const consumers = new PreviewConsumers()
let writes = Promise.resolve()
let sessionGeneration = 0
let sessionOwner, sessionHandshake = 0
const epoch = owner => epochs.get(owner) || 0
function persist(task) { const result = writes.then(task);writes = result.catch(()=>{});return result }
async function broadcast(message) { for(const client of await self.clients.matchAll({type:'window'})) client.postMessage(message) }
function usablePreview(record, key, asset) {
  return record?.key===key && record.owner===asset.owner && record.blob instanceof Blob && record.size===record.blob.size && record.size>0 && record.size<=8*1024*1024 && record.headers?.['x-asset-version']===asset.version && /^image\/(jpeg|png|webp|gif)(;|$)/i.test(record.headers?.['content-type'] || '')
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url)
  if(url.origin!==self.location.origin || request.method!=='GET' || request.headers.has('X-Media-Bypass')) return
  const match=/^(\/api\/(?:admin\/users\/\d+\/view\/)?assets)\/([^/]+)\/(preview|raw)$/.exec(url.pathname)
  if(!match || url.searchParams.has('download')) return
  // Administrator impersonation never reads/writes the user's local files/cache.
  if(match[1]!=='/api/assets') return
  const consumer = consumers.begin(event.clientId,request.headers.get('X-Media-Consumer'),request.signal)
  const scoped = new Request(request,{signal:consumer.signal})
  event.respondWith(serve(scoped,url,match[1],decodeURIComponent(match[2]),match[3],event.clientId).finally(consumer.release))
})
async function serve(request,url,base,id,kind,clientId,retry = 0) {
  if(request.signal.aborted) return new Response(null,{status:499})
  const generation = sessionGeneration
  let asset
  try { asset=await authorize(base,id) } catch(error) {
    // Backward-compatible/degraded path: the original endpoint performs its
    // own authentication. Never use local bytes without a valid manifest.
    if(error?.unavailable && generation===sessionGeneration) return fetch(new Request(request,{cache:'no-store'}))
    return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}})
  }
  if(request.signal.aborted) return new Response(null,{status:499})
  if (sessionGeneration !== generation) return new Response(null,{status:403})
  if(sessionOwner && sessionOwner!==asset.owner) {
    sessionGeneration++
    await broadcast({type:'media-session-current',owner:asset.owner})
    return new Response(null,{status:403})
  }
  const revision=epoch(asset.owner), valid=()=>generation===sessionGeneration && epoch(asset.owner)===revision
  if(kind==='raw') {
    const file=await localFile(asset,valid).catch(()=>null)
    if(!valid()) return new Response(null,{status:403})
    // Without a matching validator we must return the whole representation.
    if(file) return fileResponse(file,asset,request.headers.has('If-Range') ? null : request.headers.get('Range'))
    return fetch(request)
  }
  const size=Number(url.searchParams.get('size') || 512)
  if(![256,512,1024,2048].includes(size)) return fetch(request)
  const key=mediaKey(asset.owner,id,asset.version)+':'+size
  try {
    const record=await previews.run(key,async signal=>{
      const cached=await read('previews',key).catch(()=>null)
      if(usablePreview(cached,key,asset)) {
        // Coalesce recency writes; a read must not turn into a quota failure.
        if(Date.now()-cached.used>60000) { cached.used=Date.now(); writes=writes.then(()=>valid()?write('previews',cached):undefined).catch(()=>{}) }
        return cached
      }
      if(cached) await remove('previews',key).catch(()=>{})
      const response=await fetch(request.url,{credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])})
      if(!response.ok || !response.headers.get('Content-Type')?.startsWith('image/')) throw new Error('预览暂不可用')
      if(response.headers.get('X-Asset-Version')!==asset.version) { await response.body?.cancel();throw Object.assign(new Error('素材已更新'),{versionChanged:true}) }
      const blob=await response.blob()
      const headers=Object.fromEntries(response.headers)
      headers['cache-control']='private, no-store';delete headers['content-encoding'];headers['content-length']=String(blob.size)
      const record={key,owner:asset.owner,blob,headers,size:blob.size,used:Date.now()}
      if(blob.size<=8*1024*1024 && headers['x-asset-version']===asset.version) {
        writes=writes.then(async()=>{
          if(!valid() || !await trim(blob.size) || !valid()) return
          try { await write('previews',record) } catch { await trim(256*1024*1024) }
        }).catch(()=>{})
        await writes
      }
      return record
    },request.signal,asset.kind)
    if(!valid()) return new Response(null,{status:403})
    const duration=Number(record.headers['x-media-duration'] || asset.duration)
    if(clientId && duration>0 && Number.isFinite(duration)) {
      const client=await self.clients.get(clientId)
      if(valid()) client?.postMessage({type:'media-info',owner:asset.owner,assetId:id,duration})
    }
    return new Response(record.blob,{headers:{...record.headers,'Cache-Control':'private, no-store','X-Media-Source':'preview-cache'}})
  } catch(error) {
    if(error?.versionChanged && retry<1 && valid()) return serve(request,url,base,id,kind,clientId,retry+1)
    if(error?.name==='AbortError') return new Response(null,{status:499})
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}})
  }
}
self.addEventListener('message',event=>{
  if(event.data?.type==='cancel-preview') { consumers.cancel(event.source?.id,event.data.consumer);return }
  event.waitUntil(handleMessage(event.data).then(data=>event.ports[0]?.postMessage({ok:true,data}),error=>event.ports[0]?.postMessage({ok:false,error:error.message || '本地缓存暂不可用'})))
})
async function handleMessage(message) {
  const generation = sessionGeneration
  if(message?.type==='logout') {
    if(!Number.isSafeInteger(message.owner) || message.owner<=0) throw new Error('账号不可用')
    sessionGeneration++
    sessionHandshake++
    const owner=message.owner
    if(sessionOwner===owner) sessionOwner=undefined
    epochs.set(owner,epoch(owner)+1)
    // Invalidate other tabs immediately, even if IndexedDB is unavailable.
    await broadcast({type:'media-session-ended',owner})
    await persist(()=>clearOwner('previews',owner))
    return true
  }
  const handshake = message?.type==='session' ? ++sessionHandshake : sessionHandshake
  const user=await jsonRequest('/api/users/me',AbortSignal.timeout(15000)), owner=user.id
  if(!owner) throw new Error('请先登录')
  if(message?.type==='session') {
    if(handshake!==sessionHandshake || owner!==message.owner || generation!==sessionGeneration) throw new Error('账号已变化，请刷新页面')
    const previous = sessionOwner
    if(previous && previous!==owner) { sessionGeneration++;epochs.set(previous,epoch(previous)+1) }
    sessionOwner=owner
    await broadcast({type:'media-session-current',owner})
    if(previous && previous!==owner) await persist(()=>clearOwner('previews',previous)).catch(()=>{})
    return true
  }
  if(generation!==sessionGeneration) throw new Error('账号已变化，请重试')
  if(message.type==='stats') {
    const list=await entries('previews',owner), files=await entries('files',owner)
    return {bytes:list.reduce((n,x)=>n+x.size,0),count:list.length,files:files.length,limit:await limitBytes()}
  }
  if(message.type==='clear' || message.type==='forget-files') {
    sessionGeneration++
    epochs.set(owner,epoch(owner)+1)
    await persist(()=>clearOwner(message.type==='clear'?'previews':'files',owner));return true
  }
  if(message.type==='bind') {
    const asset=await authorize('/api/assets',message.assetId)
    if(asset.owner!==owner || generation!==sessionGeneration) throw new Error('账号已变化，请重新选择文件')
    const version=epoch(owner)
    let sha=message.sha256
    if(!sha) {
      const identity=await jsonRequest(`/api/assets/${encodeURIComponent(asset.id)}/identity`,AbortSignal.timeout(60000))
      if(identity.version!==asset.version) throw new Error('素材已更新，请重新选择文件')
      sha=identity.sha256
    } else if(message.version!==asset.version) throw new Error('素材已更新，请重新选择文件')
    await bindFile(asset,message.handle,sha,record=>persist(async()=>{
      const valid = ()=>epoch(owner)===version && generation===sessionGeneration
      if(!valid()) throw new Error('账号已变化，请重新关联')
      await write('files',record)
      if(!valid()) { await removeMatching('files',record.key,'bindingId',record.bindingId);throw new Error('账号已变化，请重新关联') }
    }))
    return true
  }
  throw new Error('不支持的缓存操作')
}

import { read, write, remove, entries, trim, clearOwner, limitBytes, mediaKey } from './media-cache/storage.js'
import { authorize, jsonRequest } from './media-cache/authorization.js'
import { LoadQueue } from './media-cache/queue.js'
import { bindFile, localFile, fileResponse, clearVerified } from './media-cache/local-files.js'
const previews = new LoadQueue(4), epochs = new Map()
let writes = Promise.resolve()
let sessionGeneration = 0
const epoch = owner => epochs.get(owner) || 0
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url)
  if(url.origin!==self.location.origin || request.method!=='GET' || request.headers.has('X-Media-Bypass')) return
  const match=/^(\/api\/(?:admin\/users\/\d+\/view\/)?assets)\/([^/]+)\/(preview|raw)$/.exec(url.pathname)
  if(!match || url.searchParams.has('download')) return
  // Administrator impersonation never reads/writes the user's local files/cache.
  if(match[1]!=='/api/assets') return
  event.respondWith(serve(request,url,match[1],decodeURIComponent(match[2]),match[3],event.clientId))
})
async function serve(request,url,base,id,kind,clientId) {
  const generation = sessionGeneration
  let asset
  try { asset=await authorize(base,id) } catch(error) {
    // Backward-compatible/degraded path: the original endpoint performs its
    // own authentication. Never use local bytes without a valid manifest.
    if(error?.unavailable) return fetch(new Request(request,{cache:'no-store'}))
    return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}})
  }
  if (sessionGeneration !== generation) return new Response(null,{status:403})
  const revision=epoch(asset.owner), valid=()=>epoch(asset.owner)===revision
  if(kind==='raw') {
    const file=await localFile(asset).catch(()=>null)
    if(!valid()) return new Response(null,{status:403})
    if(file) return fileResponse(file,asset,request.headers.get('Range'))
    return fetch(request)
  }
  const size=Number(url.searchParams.get('size') || 512)
  if(![256,512,1024,2048].includes(size)) return fetch(request)
  const key=mediaKey(asset.owner,id,asset.version)+':'+size
  try {
    const record=await previews.run(key,async signal=>{
      const cached=await read('previews',key).catch(()=>null)
      if(cached) {
        // Coalesce recency writes; a read must not turn into a quota failure.
        if(Date.now()-cached.used>60000) { cached.used=Date.now(); writes=writes.then(()=>valid()?write('previews',cached):undefined).catch(()=>{}) }
        return cached
      }
      const response=await fetch(request.url,{credentials:'include',cache:'no-store',redirect:'error',signal})
      if(!response.ok || !response.headers.get('Content-Type')?.startsWith('image/')) throw new Error('预览暂不可用')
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
    },request.signal)
    if(!valid()) return new Response(null,{status:403})
    const duration=Number(record.headers['x-media-duration'] || asset.duration)
    if(clientId && duration>0 && Number.isFinite(duration)) {
      const client=await self.clients.get(clientId)
      if(valid()) client?.postMessage({type:'media-info',owner:asset.owner,assetId:id,duration})
    }
    return new Response(record.blob,{headers:{...record.headers,'Cache-Control':'private, no-store','X-Media-Source':'preview-cache'}})
  } catch(error) {
    if(error?.name==='AbortError') return new Response(null,{status:499})
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}})
  }
}
self.addEventListener('message',event=>{
  event.waitUntil(handleMessage(event.data).then(data=>event.ports[0]?.postMessage({ok:true,data}),error=>event.ports[0]?.postMessage({ok:false,error:error.message || '本地缓存暂不可用'})))
})
async function handleMessage(message) {
  const generation = sessionGeneration
  if(message?.type==='logout') {
    sessionGeneration++
    const owner=message.owner
    epochs.set(owner,epoch(owner)+1); clearVerified(owner)
    await writes; await clearOwner('previews',owner)
    for(const client of await self.clients.matchAll({type:'window'})) client.postMessage({type:'media-session-ended',owner})
    return true
  }
  const user=await jsonRequest('/api/users/me',AbortSignal.timeout(15000)), owner=user.id
  if(!owner) throw new Error('请先登录')
  if(message.type==='stats') {
    const list=await entries('previews',owner), files=await entries('files',owner)
    return {bytes:list.reduce((n,x)=>n+x.size,0),count:list.length,files:files.length,limit:await limitBytes()}
  }
  if(message.type==='clear' || message.type==='forget-files') {
    sessionGeneration++
    epochs.set(owner,epoch(owner)+1);clearVerified(owner);await writes
    await clearOwner(message.type==='clear'?'previews':'files',owner);return true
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
    await bindFile(asset,message.handle,sha)
    if(epoch(owner)!==version || generation!==sessionGeneration) { await remove('files',mediaKey(owner,asset.id,asset.version));throw new Error('账号已变化，请重新关联') }
    return true
  }
  throw new Error('不支持的缓存操作')
}

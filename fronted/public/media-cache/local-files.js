import { read, write, remove, mediaKey } from './storage.js'
import { hashFile } from './hash.js'
import { LoadQueue } from './queue.js'
const checks = new LoadQueue(1)
const verified = new Map()
export function clearVerified(owner) { for(const [key,item] of verified) if(item.owner===owner) verified.delete(key) }
export async function bindFile(asset, handle, sha256) {
  if(!/^(img|video|audio)$/.test(asset.kind) || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('此素材暂不支持本地关联')
  if(await handle.queryPermission({ mode:'read' }) !== 'granted') throw new Error('请重新选择本地文件以允许读取')
  const file = await handle.getFile()
  if(file.size!==asset.size || await checks.run(Symbol('bind'),()=>hashFile(file))!==sha256) throw new Error('文件内容与当前云端版本不同，请选择原文件')
  const key = mediaKey(asset.owner,asset.id,asset.version)
  await write('files',{ key,owner:asset.owner,handle,sha256,used:Date.now(),size:file.size })
  verified.delete(key)
}
export async function localFile(asset) {
  const key = mediaKey(asset.owner,asset.id,asset.version)
  const link = await read('files',key)
  if(!link) return null
  try {
    // Never call requestPermission from playback or during page startup.
    if(await link.handle.queryPermission({mode:'read'})!=='granted') return null
    const file = await link.handle.getFile()
    if(file.size!==asset.size) { await remove('files',key); return null }
    const old = verified.get(key)
    if(!old || old.modified!==file.lastModified || old.size!==file.size || Date.now()-old.at>30000) {
      const hash = await checks.run(key,()=>hashFile(file))
      if(hash!==link.sha256) { await remove('files',key); verified.delete(key); return null }
      if(verified.size>=64) verified.delete(verified.keys().next().value)
      verified.set(key,{owner:asset.owner,modified:file.lastModified,size:file.size,at:Date.now()})
    }
    return file
  } catch { return null }
}
export function fileResponse(file, asset, range) {
  const headers = new Headers({'Content-Type':asset.mime,'Content-Length':String(file.size),'Cache-Control':'private, no-store','Accept-Ranges':'bytes','X-Asset-Version':asset.version,'X-Media-Source':'local','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'"})
  if (/svg|html|xml|javascript/i.test(asset.mime)) headers.set('Content-Disposition','attachment')
  if(!range) return new Response(file.stream(),{headers})
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  let start = 0, end = file.size-1
  if(match) {
    start = match[1] ? Number(match[1]) : Math.max(0,file.size-Number(match[2]))
    end = match[1] && match[2] ? Math.min(end,Number(match[2])) : end
  }
  if(!match || (!match[1]&&!match[2]) || start>end || start>=file.size || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    headers.set('Content-Range',`bytes */${file.size}`);headers.set('Content-Length','0');return new Response(null,{status:416,headers})
  }
  headers.set('Content-Range',`bytes ${start}-${end}/${file.size}`);headers.set('Content-Length',String(end-start+1))
  return new Response(file.slice(start,end+1).stream(),{status:206,headers})
}

import { read, write, removeMatching, mediaKey } from './storage.js'
import { hashFile } from './hash.js'
import { LoadQueue, abortable } from './queue.js'
const checks = new LoadQueue(1)
export async function bindFile(asset, handle, sha256, commit = record => write('files',record)) {
  if(!/^(img|video|audio)$/.test(asset.kind) || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('此素材暂不支持本地关联')
  const deadline = AbortSignal.timeout(120000)
  if(await abortable(handle.queryPermission({ mode:'read' }),deadline) !== 'granted') throw new Error('请重新选择本地文件以允许读取')
  const file = await abortable(handle.getFile(),deadline)
  if(file.size!==asset.size || await checks.run(Symbol('bind'),signal=>hashFile(file,signal),deadline)!==sha256) throw new Error('文件内容与当前云端版本不同，请选择原文件')
  deadline.throwIfAborted()
  const key = mediaKey(asset.owner,asset.id,asset.version)
  await commit({ key,owner:asset.owner,handle,sha256,bindingId:crypto.randomUUID(),used:Date.now(),size:file.size })
}
export async function localFile(asset, valid = () => true) {
  const key = mediaKey(asset.owner,asset.id,asset.version)
  const link = await read('files',key)
  if(!link) return null
  try {
    const deadline = AbortSignal.timeout(30000)
    // Never call requestPermission from playback or during page startup.
    if(await abortable(link.handle.queryPermission({mode:'read'}),deadline)!=='granted') return null
    // Coalesce the File snapshot with its digest, never a digest that another
    // caller could apply to a different getFile() result.
    return await checks.run(`${key}:${link.bindingId || link.sha256}`,async signal=>{
      if(!valid()) return null
      const current = await abortable(link.handle.getFile(),signal)
      if(current.size!==asset.size) { await removeMatching('files',key,'bindingId',link.bindingId);return null }
      // Disk-backed File objects are not immutable byte copies: preserving
      // size/mtime can make even an old File read newly edited bytes in Chrome.
      // Recheck each read; only simultaneous requests share this checked File.
      if(await hashFile(current,signal)!==link.sha256) { await removeMatching('files',key,'bindingId',link.bindingId);return null }
      if(!valid()) return null
      return current
    },deadline)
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

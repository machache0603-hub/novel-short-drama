import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { SHA256, hashFile } from '../public/media-cache/hash.js'
import { LoadQueue, abortable } from '../public/media-cache/queue.js'
import { fileResponse } from '../public/media-cache/local-files.js'
import { mediaKey } from '../public/media-cache/storage.js'

test('streaming file digest matches SHA-256 across padding and chunk boundaries', async () => {
  for(const n of [0,1,55,56,63,64,65,127,128,65537,2*1024*1024]) {
    const bytes=randomBytes(n), expected=createHash('sha256').update(bytes).digest('hex'), hash=new SHA256()
    for(let i=0;i<n;i+=37) hash.update(bytes.subarray(i,i+37))
    assert.equal(hash.digest(),expected,`length ${n}`)
    assert.equal(await hashFile(new Blob([bytes])),expected)
  }
})
test('preview queue merges consumers, caps concurrent work, and drops abandoned pending jobs',async()=>{
  const queue=new LoadQueue(4), releases=[],calls=[];let active=0,peak=0
  const task=id=>async()=>{calls.push(id);active++;peak=Math.max(peak,active);await new Promise(resolve=>releases.push(resolve));active--;return id}
  const a=new AbortController(),b=new AbortController()
  const first=queue.run('shared',task('shared'),a.signal).catch(e=>e.name)
  const shared=queue.run('shared',task('wrong'))
  const pending=Array.from({length:7},(_,i)=>queue.run('job'+i,task(i)))
  const cancelled=queue.run('cancelled',task('cancelled'),b.signal).catch(e=>e.name)
  a.abort();b.abort();await new Promise(resolve=>setTimeout(resolve,0))
  while(queue.active || queue.pending.length){releases.splice(0).forEach(fn=>fn());await new Promise(resolve=>setTimeout(resolve,0))}
  assert.equal(await first,'AbortError');assert.equal(await cancelled,'AbortError');assert.equal(await shared,'shared');await Promise.all(pending)
  assert.equal(peak,4);assert.equal(calls.filter(x=>x==='shared').length,1);assert(!calls.includes('wrong'));assert(!calls.includes('cancelled'))
})
test('local media supports byte ranges without buffering a complete video',async()=>{
  const file=new Blob(['0123456789']), asset={mime:'video/mp4',version:'v1'}
  for(const [range,status,content] of [[null,200,'0123456789'],['bytes=2-5',206,'2345'],['bytes=7-',206,'789'],['bytes=-3',206,'789'],['bytes=0-99',206,'0123456789'],['bytes=20-',416,''],['bytes=5-2',416,''],['bytes=-0',416,''],['bytes=0-1,4-5',416,'']]) {
    const response=fileResponse(file,asset,range);assert.equal(response.status,status,range);assert.equal(await response.text(),content);assert.equal(response.headers.get('X-Media-Source'),'local')
  }
  assert.notEqual(mediaKey(1,'id','v1'),mediaKey(2,'id','v1'));assert.notEqual(mediaKey(1,'id','v1'),mediaKey(1,'id','v2'))
})

test('a slow video poster leaves capacity for images, while video extraction stays serial', async () => {
  const queue = new LoadQueue(4, { video: 1 }), releases = [], started = []
  const video = id => queue.run(id, () => new Promise(resolve => { started.push(id); releases.push(resolve) }), undefined, 'video')
  const a = video('a'), b = video('b')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(await queue.run('image', () => 'image'), 'image')
  assert.deepEqual(started, ['a'])
  releases.shift()(); await a; await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(started, ['a', 'b'])
  releases.shift()(); await b
})

function localHarness(hash = hashFile) {
  const records = new Map()
  const source = readFileSync(new URL('../public/media-cache/local-files.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace(/export /g, '')
  const read = async (_store, key) => records.get(key)
  const write = async (_store, value) => { records.set(value.key, value) }
  const remove = async (_store, key) => { records.delete(key) }
  const removeMatching = async (_store, key, property, value) => { if(records.get(key)?.[property] === value) records.delete(key) }
  const api = new Function('read','write','remove','removeMatching','mediaKey','hashFile','LoadQueue','abortable', `${source};return {bindFile,localFile}`)(read,write,remove,removeMatching,mediaKey,hash,LoadQueue,abortable)
  return { ...api, records }
}
const localAsset = { owner: 1, id: 'a', version: 'v1', kind: 'video', mime: 'video/mp4', size: 4 }
const originalFile = () => new File(['good'], 'a.mp4', { lastModified: 100 })
const alteredFile = () => new File(['evil'], 'a.mp4', { lastModified: 100 })
const localDigest = createHash('sha256').update('good').digest('hex')
function linkRecord(handle) { return {key: mediaKey(1,'a','v1'), owner:1, handle, sha256:localDigest, bindingId:'one'} }

test('coalesced local reads return the exact checked snapshot, not a different concurrent file', async () => {
  let finish, started
  const hashing = new Promise(resolve => { started = resolve })
  const h = localHarness(async file => { started(); await new Promise(resolve => { finish = resolve }); return hashFile(file) })
  let current = originalFile()
  const record = linkRecord({ queryPermission:async ()=>'granted', getFile:async()=>current })
  h.records.set(record.key, record)
  const first = h.localFile(localAsset); await hashing
  current = alteredFile()
  const second = h.localFile(localAsset)
  await new Promise(resolve => setTimeout(resolve, 0)); finish()
  for(const file of await Promise.all([first, second])) if(file) assert.equal(await file.text(), 'good')
})

test('same-size/mtime replacement never reuses a digest for a fresh unchecked File', async () => {
  const h = localHarness()
  let current = originalFile()
  const record = linkRecord({ queryPermission:async ()=>'granted', getFile:async()=>current })
  h.records.set(record.key, record)
  assert.equal(await (await h.localFile(localAsset)).text(),'good')
  current = alteredFile()
  const file = await h.localFile(localAsset)
  assert.equal(file,null)
})

test('disk-backed File changes with preserved size/mtime are rehashed before the next range',async()=>{
  const h=localHarness();let content='good'
  const diskFile={size:4,lastModified:100,stream:()=>new Blob([content]).stream(),slice:(a,b)=>new Blob([content]).slice(a,b)}
  const record=linkRecord({queryPermission:async()=>'granted',getFile:async()=>diskFile})
  h.records.set(record.key,record)
  assert.equal(await h.localFile(localAsset),diskFile)
  content='evil'
  assert.equal(await h.localFile(localAsset),null)
})

test('an older failed read cannot erase a newer local association', async () => {
  let finish, started
  const hashing = new Promise(resolve => { started=resolve })
  const h = localHarness(async file => { started();await new Promise(resolve=>{finish=resolve});return hashFile(file) })
  const old = linkRecord({ queryPermission:async ()=>'granted', getFile:async()=>alteredFile() })
  h.records.set(old.key, old)
  const pending = h.localFile(localAsset);await hashing
  h.records.set(old.key, {...old,bindingId:'new',handle:{queryPermission:async ()=>'granted',getFile:async()=>originalFile()}})
  finish();assert.equal(await pending,null)
  assert.equal(h.records.get(old.key)?.bindingId,'new')
})

test('a stalled local read can be cancelled so the next queued file still loads',async()=>{
  const queue = new LoadQueue(1), controller = new AbortController()
  let reading
  const started = new Promise(resolve=>{reading=resolve})
  const stalled = {stream:()=>new ReadableStream({pull(){reading()}})}
  const pending = queue.run('stalled',signal=>hashFile(stalled,signal),controller.signal).catch(e=>e.name)
  await started
  const next = queue.run('next',()=>hashFile(originalFile()))
  controller.abort()
  assert.equal(await pending,'AbortError');assert.equal(await next,localDigest)
})

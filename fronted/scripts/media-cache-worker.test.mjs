import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { LoadQueue } from '../public/media-cache/queue.js'
import { PreviewConsumers } from '../public/media-cache/consumers.js'
import { mediaKey } from '../public/media-cache/storage.js'

function workerHarness(overrides = {}) {
  const records = new Map(), messages = []
  const asset = { owner:1,id:'a',version:'v1',kind:'img',size:4,mime:'image/png' }
  const deps = {
    read:async (s,k)=>records.get(s+k), write:async(s,r)=>{records.set(s+r.key,r)}, remove:async(s,k)=>{records.delete(s+k)},
    removeMatching:async(s,k,p,v)=>{if(records.get(s+k)?.[p]===v)records.delete(s+k)},
    entries:async()=>[], trim:async()=>true, clearOwner:async(s)=>{for(const k of records.keys())if(k.startsWith(s))records.delete(k)}, limitBytes:async()=>256*1024*1024,
    mediaKey, LoadQueue, PreviewConsumers, authorize:async()=>({...asset}), jsonRequest:async()=>({id:1}),
    bindFile:async(a,h,sha,commit)=>commit({key:mediaKey(a.owner,a.id,a.version),owner:a.owner,bindingId:'one'}),
    localFile:async()=>null,fileResponse:()=>new Response('local'),clearVerified:()=>{},
    fetch:async()=>new Response('good',{headers:{'Content-Type':'image/png','X-Asset-Version':'v1'}}),
    self:{addEventListener:()=>{},clients:{matchAll:async()=>[{postMessage:m=>messages.push(m)}],get:async()=>null}},
    ...overrides,
  }
  const source = readFileSync(new URL('../public/media-cache-worker.js',import.meta.url),'utf8').replace(/^import .*$/gm,'')
  const api = new Function(...Object.keys(deps), `${source};return {serve,handleMessage}`)(...Object.values(deps))
  const preview = () => { const url=new URL('https://example.test/api/assets/a/preview?size=256');return api.serve(new Request(url),url,'/api/assets','a','preview','client') }
  return {...api,preview,records,messages,asset}
}

test('logout invalidates all tabs even when storage cleanup fails',async()=>{
  const h=workerHarness({clearOwner:async()=>{throw Error('disk unavailable')}})
  await assert.rejects(h.handleMessage({type:'logout',owner:1}),/disk unavailable/)
  assert.deepEqual(h.messages,[{type:'media-session-ended',owner:1}])
})

test('corrupt preview records are discarded and fetched again',async()=>{
  let downloads=0
  const h=workerHarness({fetch:async()=>{downloads++;return new Response('good',{headers:{'Content-Type':'image/png','X-Asset-Version':'v1'}})}})
  h.records.set('previews'+mediaKey(1,'a','v1')+':256',{key:mediaKey(1,'a','v1')+':256',owner:1,blob:null})
  const response=await h.preview()
  assert.equal(response.status,200);assert.equal(await response.text(),'good');assert.equal(downloads,1)
})

test('an overwrite between manifest and image fetch reauthorizes the new version',async()=>{
  let reads=0
  const h=workerHarness({authorize:async()=>({owner:1,id:'a',kind:'img',version:++reads===1?'v1':'v2'}),fetch:async()=>new Response('new',{headers:{'Content-Type':'image/png','X-Asset-Version':'v2'}})})
  assert.equal(await (await h.preview()).text(),'new');assert.equal(reads,2)
  assert(!h.records.has('previews'+mediaKey(1,'a','v1')+':256'))
  assert(h.records.has('previews'+mediaKey(1,'a','v2')+':256'))
})

test('forgetting files while a bind hashes prevents a late association from reappearing',async()=>{
  let finish,started
  const hashing=new Promise(resolve=>{started=resolve})
  const h=workerHarness({bindFile:async(a,_h,_sha,commit)=>{started();await new Promise(resolve=>{finish=resolve});await commit({key:mediaKey(a.owner,a.id,a.version),owner:a.owner,bindingId:'one'})}})
  const pending=h.handleMessage({type:'bind',assetId:'a',version:'v1',sha256:'a'.repeat(64)}).catch(e=>e)
  await hashing;await h.handleMessage({type:'forget-files'});finish()
  assert(await pending instanceof Error);assert.equal(h.records.size,0)
})

test('account change broadcasts to old tabs and rejects their late previews',async()=>{
  let owner=1,finish,started
  const downloading=new Promise(resolve=>{started=resolve})
  const h=workerHarness({jsonRequest:async()=>({id:owner}),fetch:async()=>{started();await new Promise(resolve=>{finish=resolve});return new Response('good',{headers:{'Content-Type':'image/png','X-Asset-Version':'v1'}})}})
  await h.handleMessage({type:'session',owner:1})
  const pending=h.preview();await downloading
  owner=2;await h.handleMessage({type:'session',owner:2});finish()
  assert.equal((await pending).status,403)
  assert.deepEqual(h.messages.at(-1),{type:'media-session-current',owner:2})
  assert.equal(h.records.size,0)
})

test('explicit preview cancellation is scoped to the requesting tab and handles abort-before-fetch',()=>{
  const c=new PreviewConsumers(),token='12345678-1234-1234-1234-123456789abc',signal=new AbortController().signal
  const a=c.begin('tab-a',token,signal),b=c.begin('tab-b',token,signal)
  c.cancel('tab-a',token);assert(a.signal.aborted);assert(!b.signal.aborted)
  a.release();assert(c.begin('tab-a',token,signal).signal.aborted)
  b.release();assert.equal(c.active.size,1)
})

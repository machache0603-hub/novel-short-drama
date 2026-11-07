import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import { SHA256, hashFile } from '../public/media-cache/hash.js'
import { LoadQueue } from '../public/media-cache/queue.js'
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

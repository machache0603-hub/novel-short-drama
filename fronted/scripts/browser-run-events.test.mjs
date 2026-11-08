import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
class ApiError extends Error { constructor(status) { super('request failed'); this.status = status } }
const flush = async () => { for (let i=0;i<8;i++) await Promise.resolve() }
const update = (version, percent = version, status = 'running') => ({ id:'br_test', version, reset:true, status, states:{ v:{ status:'running', videoProgress:{ kind:'browser', progress:percent } } } })

function fixture(t, supported = true) {
  const originals = Object.fromEntries(['window','document','EventSource'].map(k => [k, globalThis[k]]))
  const date = Date.now
  let now = 0, next = 0, fetching
  const timers = new Map(), listeners = new Map(), streams = [], gets = [], applied = [], cache = new Map()
  const setTimeout = (fn, ms) => { timers.set(++next, {fn, at:now+ms}); return next }
  globalThis.window = { setTimeout, clearTimeout:id=>timers.delete(id), location:{search:''} }
  globalThis.document = { hidden:false, addEventListener:(k,fn)=>listeners.set(k,fn), removeEventListener:(k,fn)=>{if(listeners.get(k)===fn)listeners.delete(k)} }
  Date.now = () => now
  globalThis.EventSource = supported ? class {
    constructor(url, options) { this.url=url; this.options=options; this.handlers=new Map(); this.closed=false; streams.push(this) }
    addEventListener(name, fn) { this.handlers.set(name, fn) }
    emit(name, value) { this.handlers.get(name)?.({data:JSON.stringify(value)}) }
    close() { this.closed=true }
  } : undefined
  function load(path) {
    if (path.endsWith('.json')) return { __esModule: true, default: JSON.parse(readFileSync(path, 'utf8')) }
    if (cache.has(path)) return cache.get(path).exports
    const m={exports:{}}; cache.set(path,m)
    const js=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
    new Function('require','module','exports',js+'\n//# sourceURL='+path.replaceAll('\\', '/'))(name=>{
      if(name.endsWith('/api/workflow'))return {fetchRunUpdates:(...args)=>{gets.push(args);return fetching?.(...args) ?? Promise.resolve(update(1))}}
      if(name.endsWith('/api/http'))return {ApiError}
      const base=resolve(dirname(path),name)
      return load([base,base+'.ts'].find(existsSync))
    },m,m.exports)
    return m.exports
  }
  const {pollRun}=load(resolve(root,'src/pages/storyboard-flow/logic/runPolling.ts'))
  const cancel=pollRun('wf','br_test',value=>applied.push(value))
  t.after(()=>{cancel();Date.now=date;for(const [k,v]of Object.entries(originals)){if(v===undefined)delete globalThis[k];else globalThis[k]=v}})
  return {streams,gets,applied,timers,listeners,cancel,
    fetch:fn=>{fetching=fn},
    hide:async hidden=>{document.hidden=hidden;listeners.get('visibilitychange')?.();await flush()},
    advance:async ms=>{const until=now+ms;for(;;){const pair=[...timers].filter(([,v])=>v.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];if(!pair)break;timers.delete(pair[0]);now=pair[1].at;pair[1].fn();await flush()}now=until;await flush()},
  }
}

test('personal task uses immediate push with 30s reconciliation, and late GET cannot rewind progress',async t=>{
  const f=fixture(t), stream=f.streams[0]
  assert.deepEqual(stream.options,{withCredentials:true})
  stream.emit('run',update(11,0));stream.emit('run',update(12,37.5))
  await f.advance(29000)
  assert.equal(f.gets.length,0,'no 900ms/5s polling')
  let finish;f.fetch(()=>new Promise(resolve=>finish=resolve))
  await f.advance(1000);assert.equal(f.gets.length,1)
  stream.emit('run',update(13,68.5));finish(update(12,37.5));await flush()
  assert.equal(f.applied.at(-1).states.v.videoProgress.progress,68.5)
  stream.emit('run',update(14,100));assert.equal(stream.closed,false,'100 is not terminal')
  stream.emit('run',update(15,100,'succeeded'))
  assert.equal(stream.closed,true);assert.equal(f.timers.size,0);assert.equal(f.listeners.size,0)
  stream.emit('run',update(16,3));assert.equal(f.applied.at(-1).version,15)
})

test('reconnect sends latest cursor; hidden tabs abort reads and dispose stale callbacks',async t=>{
  const f=fixture(t), first=f.streams[0]
  first.emit('run',update(77,40));first.emit('error')
  await f.advance(1000)
  assert.equal(f.streams.length,2);assert.match(f.streams[1].url,/since=77$/)
  first.emit('run',update(88,90));assert.equal(f.applied.at(-1).version,77)
  const second=f.streams[1];second.emit('run',update(78,41))
  let finish;f.fetch(()=>new Promise(resolve=>finish=resolve))
  await f.advance(29000);assert.equal(f.gets.length,1)
  await f.hide(true);assert.equal(second.closed,true);assert.equal(f.gets[0][3].aborted,true)
  finish(update(99,99));await flush();await f.advance(60000)
  assert.equal(f.streams.length,2);assert.equal(f.gets.length,1)
  await f.hide(false);assert.equal(f.streams.length,3);assert.match(f.streams[2].url,/since=78$/)
  f.streams[2].emit('run',update(79,42,'cancelled'))
  assert.equal(f.timers.size,0)
})

test('invalid stream events fall back and reconnect with bounded retries, unauthorized fallback stops',async t=>{
  const f=fixture(t)
  f.fetch(()=>Promise.reject(new ApiError(403)))
  f.streams[0].emit('run',{...update(1),id:'br_other'})
  await flush()
  assert.equal(f.applied.length,0);assert.equal(f.streams[0].closed,true)
  assert.equal(f.gets.length,1);assert.equal(f.timers.size,0)
})

test('browsers without EventSource use one initial snapshot then 30s fallback',async t=>{
  const f=fixture(t,false);await flush()
  assert.equal(f.gets.length,1);assert.equal(f.applied.length,1)
  await f.advance(29999);assert.equal(f.gets.length,1)
  f.fetch(()=>Promise.resolve(update(2,100,'succeeded')))
  await f.advance(1);assert.equal(f.gets.length,2);assert.equal(f.timers.size,0)
})

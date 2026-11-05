import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

function load(name, api = {}) {
 const code=ts.transpileModule(readFileSync(resolve('src/pages/storyboard-flow/logic',name+'.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const module={exports:{}};new Function('require','module','exports',code)(()=>api,module,module.exports);return module.exports
}
const tick=()=>new Promise(r=>setImmediate(r))
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}

test('picker cancels stale search, debounces keystrokes and keeps pagination/cache scoped',async()=>{
 const calls=[];const api={tree:async()=>[],list:(params,signal)=>{const pending=deferred();calls.push({params,signal,...pending});return pending.promise}}
 const {createAssetPickerData}=load('assetPickerData');const store=createAssetPickerData(api)
 store.open('img');assert.equal(calls.length,1)
 store.changeQuery('林');store.changeQuery('林昭');assert.equal(calls[0].signal.aborted,true)
 calls[0].resolve({items:[{id:'stale'}],next:'',total:1});await tick();assert.deepEqual(store.snapshot().items,[])
 await new Promise(r=>setTimeout(r,330));assert.equal(calls.length,2);assert.equal(calls[1].params.q,'林昭')
 calls[1].resolve({items:[{id:'a'}],next:'a',total:2});await tick()
 store.loadMore();store.loadMore();assert.equal(calls.length,3);assert.equal(calls[2].params.after,'a')
 calls[2].resolve({items:[{id:'b'}],next:'',total:2});await tick();assert.deepEqual(store.snapshot().items.map(x=>x.id),['a','b'])
 store.changeDir('另一个目录');assert.equal(calls.length,4);store.close();calls[3].resolve({items:[{id:'late'}],next:'',total:1});await tick();assert.equal(store.snapshot().open,false);assert.deepEqual(store.snapshot().items,[])
 store.open('img');assert.equal(calls.length,5);calls[4].resolve({items:[{id:'first'}],next:'',total:1});await tick();store.close();store.open('img');await tick();assert.equal(calls.length,5);assert.equal(store.snapshot().items[0].id,'first')
 store.refresh();assert.equal(calls.length,6);store.dispose();assert.equal(calls[5].signal.aborted,true)
 const other=createAssetPickerData(api);other.open('img');assert.equal(calls.length,7);other.dispose()
})

test('thumbnail queue bounds concurrency, cancels offscreen work, caches versions and releases blobs',async()=>{
 const calls=[];const {createAssetPickerPreview}=load('assetPickerPreview',{fetchAssetPreview:(url,signal)=>{const pending=deferred();calls.push({url,signal,...pending});return pending.promise}})
 const cache=createAssetPickerPreview();const controllers=Array.from({length:6},()=>new AbortController())
 const results=controllers.map((c,i)=>cache.load('k'+i,'/preview/'+i,c.signal).catch(e=>e.name))
 assert.equal(calls.length,4);controllers[4].abort()
 for(let i=0;i<4;i++) calls[i].resolve(new Blob(['image']))
 await tick();assert.equal(calls.length,5);assert.equal(calls[4].url,'/preview/5')
 calls[4].resolve(new Blob(['image']));const output=await Promise.all(results);assert.equal(output[4],'AbortError')
 const again=await cache.load('k0','/preview/0',new AbortController().signal);assert.equal(again,output[0]);assert.equal(calls.length,5)
 const changed=cache.load('k0-v2','/preview/0',new AbortController().signal);assert.equal(calls.length,6);calls[5].resolve(new Blob(['new']));assert.notEqual(await changed,again)
 cache.clear();await assert.rejects(fetch(again))
})

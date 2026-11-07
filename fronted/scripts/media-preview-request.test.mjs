import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const source=ts.transpileModule(readFileSync(new URL('../src/api/asset.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
function load(navigator,crypto,fetch) {
  const exports={}
  new Function('exports','require','navigator','crypto','fetch',source)(exports,()=>({}),navigator,crypto,fetch)
  return exports.fetchAssetPreview
}
test('preview requests work without Service Worker or secure-context randomUUID',async()=>{
  const fetchPreview=load({}, {}, async(_url,options)=>{
    assert.equal(options.credentials,'include');assert.equal(options.headers,undefined)
    return new Response('preview',{headers:{'Content-Type':'image/png'}})
  })
  assert.equal(await (await fetchPreview('/api/assets/a/preview',new AbortController().signal)).text(),'preview')
})
test('preview abort explicitly cancels its own worker consumer',async()=>{
  const messages=[],id='12345678-1234-1234-1234-123456789abc',controller=new AbortController()
  const fetchPreview=load({serviceWorker:{controller:{postMessage:message=>messages.push(message)}}},{randomUUID:()=>id},async(_url,options)=>{
    assert.equal(options.headers['X-Media-Consumer'],id)
    return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))
  })
  const pending=fetchPreview('/api/assets/a/preview',controller.signal).catch(e=>e.name)
  controller.abort();assert.equal(await pending,'AbortError');assert.deepEqual(messages,[{type:'cancel-preview',consumer:id}])
})

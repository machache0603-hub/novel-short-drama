import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeReferenceTimings } from '../doubao-browser/reference-timings.js'
import { advanceDirectReference } from '../doubao-browser/direct-reference.js'

test('原生耗时只合并同一资产、SHA 和序号，首测值及旧空记录保持',()=>{
  const one={assetId:'one',sha256:'a'.repeat(64),referenceIndex:0,bytes:100,authorizationMs:0}
  const two={assetId:'two',sha256:'b'.repeat(64),referenceIndex:1,bytes:100,bindingMs:8}
  assert.deepEqual(mergeReferenceTimings(),[])
  const result=mergeReferenceTimings([two,one],[{...one,authorizationMs:99,bindingMs:12,url:'https://private/token'},{...one,assetId:'foreign',bindingMs:999}])
  assert.deepEqual(result,[{...one,bindingMs:12},two]);assert.equal(JSON.stringify(result).includes('private'),false)
})

test('页面申请授权和引用绑定分别采集真实耗时，恢复已知票据不重复申请',async()=>{
  const sha256='a'.repeat(64),job={id:'one',references:[{assetId:'image',name:'同名.png',sha256}]}
  let local={referenceIndex:0,canvasNodeId:'node',canvasSessionURL:'https://www.doubao.com/chat/123'},phase='none',puts=0
  const timings=[],ticket={id:'ticket',sha256,url:'https://fixture.invalid',authorization:'fixture-only'}
  const io={save:async value=>{local=structuredClone(value)},progress:async()=>{},confirmActive:async()=>{},observeTiming:async value=>timings.push(value),
    api:async(path,body,method)=>{if(path.endsWith('/metadata'))return{sha256,size:1000};if(method==='PUT'){puts++;phase='uploading'}return{phase,id:'ticket',sha256}},
    page:async()=>{await new Promise(r=>setTimeout(r,12));return{ok:true,ticket}},checkReference:async()=>{},release:async()=>{},
  }
  await advanceDirectReference(job,local,io);phase='uploaded';await advanceDirectReference(job,local,io)
  assert.equal(puts,1);assert.equal(local.referenceIndex,1)
  assert.equal(timings.filter(value=>value.authorizationMs!==undefined).length,1)
  assert.ok(timings.find(value=>value.authorizationMs!==undefined).authorizationMs>=5)
  assert.ok(timings.find(value=>value.bindingMs!==undefined).bindingMs>=5)
  for(const value of timings){assert.equal(value.assetId,'image');assert.equal(value.sha256,sha256);assert.equal(value.referenceIndex,0);assert.equal(value.bytes,1000)}
})

// 独立浏览器与拦截页面，只验证原生契约；所有网络请求均被隔离。
import assert from 'node:assert/strict'
import { nativeFixture } from './native-video-fixture.mjs'
import { installNativeVideoRuntime } from '../doubao-browser/native-video-runtime.js'
import { nativeVideoPage } from '../doubao-browser/native-video-page.js'
import { batchPage } from '../doubao-browser/batch-page.js'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
const f = nativeFixture(), payloads = ['70','71','72'].map(id=>f.add(id,2))
for (const p of payloads) { await f.bind(p,0);await f.bind(p,1);p.job.promptParts=[{text:p.job.id+'\n镜头：'},{assetId:'asset-1'},{text:'。'}] }
let network = 0
await page.route('**/*',route=>{
  if(route.request().url()===f.canvasURL) return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>[role=application]{min-height:600px}.react-flow__node{padding:10px} [contenteditable]{min-height:40px}</style><div role="application" aria-label="无限画布"></div>'})
  network++;return route.abort()
})
try {
  await page.goto(f.canvasURL)
  await page.evaluate(({items,instruction,payloads})=>{
    window.clicks=0;window.submitted=[];document.addEventListener('click',()=>clicks++);document.addEventListener('keydown',()=>clicks++)
    const surface=document.querySelector('[role=application]'), key={canvasId:'canvas',generation:1}, drafts=new Map(), inputs=new Map()
    const projection={key,status:{phase:'ready'},document:{itemsById:items}}
    const env={binding:{getProjectionState:()=>projection},runtime:{key,getStatus:()=>({phase:'ready',active:true}),itemCreation:{create(){throw Error('不允许新建')}}}}
    surface.__reactFiber$fixture={dependencies:{firstContext:{memoizedValue:env}}}
    const services={canvasId:'canvas',conversationId:'123',instructionSets:{getSnapshot:()=>({status:'ready',data:{video:instruction}})},referenceSelection:{getSnapshot:()=>({active:false})},ensureItemPersisted:async()=>{},drafts:{get:id=>drafts.get(id),save:(id,value)=>drafts.set(id,value),getPhase:()=> 'idle'}}
    for(const p of payloads){
      const node=document.createElement('div');node.className='react-flow__node';node.dataset.id=p.nodeId
      const resource=document.createElement('div');resource.dataset.canvasOpenResourceId='video:'+p.nodeId;resource.textContent=p.job.title;node.append(resource);surface.append(node)
      const controller={generator:true,phase:'idle',submitInFlight:false,updateGeneratorRatio:()=>{},submit:async value=>{submitted.push({id:p.nodeId,value});await Promise.resolve();if(submitted.length!==3)throw Error('未集中调用');items[p.nodeId].asset={status:'generating',generationTask:{creationTaskId:'test-'+p.nodeId}}}}
      resource.__reactFiber$fixture={memoizedProps:{node:{data:{entityId:p.nodeId},canEdit:true},controller,services}}
    }
    window.mount=id=>{
      const draft=drafts.get(id),state={actionValue:draft?.actionValues||{},editorV2Document:draft?.editorV2Document?.document||{type:'doc',content:[{type:'paragraph',content:[]}]}}
      const composer=document.createElement('div');composer.dataset.canvasGenerationComposer='video';composer.dataset.canvasGenerationItemId=id;composer.hidden=true
      const input=document.createElement('div');input.contentEditable='true';composer.append(input);surface.append(composer)
      const engine={runtime:{identity:{inputId:'canvas-generator:canvas:'+id,chatId:'123'},stores:{input:{getState:()=>state,setState:patch=>Object.assign(state,patch)}}},editorRuntime:{getDocument:()=>state.editorV2Document,runProgrammaticUpdate:fn=>fn(),setDocument:value=>{state.editorV2Document=value.document;state.editorValue={data:[{type:'text',text:value.textMirror}]};input.textContent=value.textMirror;queueMicrotask(()=>{const d=drafts.get(id);drafts.set(id,{...d,actionValues:state.actionValue,editorV2Document:{document:state.editorV2Document,textMirror:value.textMirror},editorValue:state.editorValue})})}}}
      input.__reactFiber$fixture={dependencies:{firstContext:{memoizedValue:engine}}};inputs.set(id,engine)
    }
    window.fixture={drafts,inputs,items,payloads,services};window.__mojianPageRuntimeV1={get:()=>({accountOf:()=> 'fixture'})}
  },{items:f.items,instruction:f.instruction,payloads})
  await page.addScriptTag({content:`(${installNativeVideoRuntime.toString()})();window.prepare=${nativeVideoPage.toString()};window.batch=${batchPage.toString()};`})
  await page.evaluate(()=>mount('71'))
  const prepared=await page.evaluate(async()=>Promise.all(fixture.payloads.map(p=>prepare('prepare-native-draft',p))))
  assert.ok(prepared.every(r=>r.ok),JSON.stringify(prepared))
  assert.equal(await page.locator('[data-canvas-generation-composer]').count(),1)
  assert.equal(await page.locator('[contenteditable]').textContent(),await page.evaluate(()=>fixture.drafts.get('71').prompt))
  assert.equal(await page.evaluate(()=>clicks),0)
  console.log('PASS: 三节点并行、未挂载编辑器、隐藏输入同步、零点击')
  await page.evaluate(()=>fixture.drafts.delete('70'))
  assert.equal((await page.evaluate(()=>prepare('prepare-native-draft',fixture.payloads[0]))).fingerprint,prepared[0].fingerprint)
  const entries=payloads.map((p,i)=>({jobId:p.job.id,attempt:1,nodeId:p.nodeId,fingerprint:prepared[i].fingerprint}))
  assert.equal((await page.evaluate(entries=>batch('submit-check',{canvasURL:location.href,entries}),entries)).ok,true)
  await page.evaluate(()=>fixture.inputs.get('71').runtime.stores.input.getState().actionValue={})
  assert.equal((await page.evaluate(entries=>batch('submit-all',{canvasURL:location.href,entries}),entries)).ok,false)
  assert.equal(await page.evaluate(()=>submitted.length),0)
  await page.evaluate(()=>fixture.inputs.get('71').runtime.stores.input.setState({actionValue:fixture.drafts.get('71').actionValues}))
  const sent=await page.evaluate(entries=>batch('submit-all',{canvasURL:location.href,entries}),entries)
  assert.equal(sent.ok,true,JSON.stringify(sent));assert.ok(sent.results.every(r=>r.accepted));assert.equal(await page.evaluate(()=>submitted.length),3)
  assert.equal(await page.evaluate(()=>clicks),0);assert.equal(network,0)
  console.log('PASS: 丢失草稿恢复、发送前变更阻断、同次调用提交、零真实请求')
} finally {await browser.close()}

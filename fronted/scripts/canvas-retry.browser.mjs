// Browser plugin not available. Isolated built UI + local API fixtures; no remote generation.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

const root=fileURLToPath(new URL('../dist',import.meta.url)),owner=99872,wf='wf_canvas_protocol',run='cv_fixture'
const artifacts=process.argv.find(arg=>arg.startsWith('--artifacts='))?.slice(12)||resolve(tmpdir(),'mojian-canvas-retry-ui')
mkdirSync(artifacts,{recursive:true})
const mode={id:'text',name:'文生视频',workflow:'',durationMin:1,durationMax:15,durationDefault:5,promptMax:4000,imageMin:0,imageMax:0,resolutions:[],aspectRatios:['auto','16:9','9:16','1:1','4:3','3:4'],seed:false}
const omni={...mode,id:'omni',name:'全能参考',imageMax:10,videoMax:1,audioMax:0,totalMediaMax:11}
const devices=[{id:'exe',name:'本机辅助程序',runtime:'electron',version:'0.1.3',lastSeen:new Date().toISOString()},{id:'chrome',name:'工作浏览器',runtime:'chrome',version:'0.1.1',lastSeen:new Date().toISOString()}]
const model=device=>({ref:`canvas-protocol:${device.id}:seedance-2.0-fast`,name:`画布协议 · ${device.name} · Seedance 2.0 Fast`,protocol:'doubao-canvas-workspace',source:'personal',ready:true,model:'seedance-2.0-fast',runtime:device.runtime,connectionName:device.name,executionKind:'canvas-protocol',defaultMode:'text',modes:device.id==='exe'?[mode,omni]:[mode]})
const fixtureImage=readFileSync(new URL('../../packages/canvas-protocol/tests/fixtures/reference.png',import.meta.url))
let phase='canvas_failed',version=1,runStatus='failed',pairCount=0,resumeCount=0,stopCount=0,newGenerations=0
let blockUpload=false,uploadRelease
let uploadedFiles,generationPercent
let batch=null
const batchRequests=[]
const errors=[],checks=[]
let definition={id:wf,name:'画布协议验收',updatedAt:new Date().toISOString(),nodes:[{id:'v',title:'协议视频',role:'video',io:false,x:500,y:280,model:model(devices[0]).ref,input:'固定镜头，纸船漂过平静水面。',instr:'',instructions:'',reads:[],writes:[],video:{mode:'text',durationSec:5,aspectRatio:'16:9'},attachments:[]}],edges:[],groups:[]}
let activeId=run,retryAvailable=false,retryCount=0,statusReads=0
const failure={stage:'generation_poll',assetStatus:3,taskCode:2}
const states=()=>({v:{status:runStatus==='failed'?'failed':'queued',output:'',tokens:0,durationMs:0,videoProgress:{phase,kind:'indeterminate',progress:0,label:runStatus==='failed'?'生成失败':'核对原任务'},...(runStatus==='failed'?{canvasFailure:failure,error:'原审核失败'}:{})}})
const detail=()=>({workflow:definition,historyIndexed:true,lastRun:{id:activeId,videoNodeId:'v',status:runStatus,startedAt:new Date().toISOString(),states:states()}})
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname
    const json=data=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({code:0,data}))}
    if(path==='/api/users/me')return json({id:owner,nickname:'协议验收',role:'user'})
    if(path==='/api/assets/upload'&&req.method==='POST'){for await(const _ of req)void _;if(blockUpload)await new Promise(resolve=>{uploadRelease=resolve});return json([{id:'ref-image',name:'reference.png',path:'reference.png',dir:'工作流附件',kind:'img',mime:'image/png',size:fixtureImage.length,tags:[],updatedAt:new Date().toISOString()}])}
    if(path.startsWith('/api/assets/ref-image/')){res.setHeader('Content-Type','image/png');res.end(fixtureImage);return}
    if(path==='/api/workflows')return json([{id:wf,name:definition.name,nodeCount:1,updatedAt:definition.updatedAt}])
    if(path===`/api/workflows/${wf}`||path===`/api/workflows/${wf}/canvas`){
      if(req.method==='PUT'){const chunks=[];for await(const chunk of req)chunks.push(chunk);definition={...definition,...JSON.parse(Buffer.concat(chunks).toString())};return json(null)}
      return json(detail())
    }
    if(path===`/api/workflows/${wf}/canvas-video/${run}/retry`){
      if(req.method==='GET'){statusReads++;return json({available:retryAvailable,...(retryAvailable?{expiresAt:new Date(Date.now()+1800000).toISOString()}:{reason:'原会话已清理或不可用，请选择重新生成'})})}
      assert.equal(req.method,'POST');assert.ok(retryAvailable);retryCount++;activeId='cv_retry_child';runStatus='running';phase='canvas_preparing';version++;return json({runId:activeId})
    }
    if(path===`/api/workflows/${wf}/run`&&req.method==='POST'){newGenerations++;activeId='cv_regenerated';runStatus='running';phase='canvas_preparing';version++;return json({runId:activeId})}
    if(path===`/api/workflows/${wf}/runs/${activeId}/updates`)return json({id:activeId,version,reset:true,status:runStatus,states:states()})
    if(path===`/api/workflows/${wf}/runs/${activeId}`)return json(detail().lastRun)
    if(path==='/api/workflows/video-models')return json({list:devices.map(model),protocols:[]})
    if(path==='/api/workflows/canvas-video/devices')return json(devices)
    if(path==='/api/workflows/canvas-video/pairing'&&req.method==='POST'){pairCount++;return json({code:`${owner}.fixture-${pairCount}`,expiresAt:new Date(Date.now()+300000).toISOString()})}
    if(path==='/api/workflows/canvas-video/devices/chrome'&&req.method==='DELETE'){devices.splice(devices.findIndex(d=>d.id==='chrome'),1);return json(null)}
    if(path===`/api/workflows/canvas-video/jobs/${run}/resume`&&req.method==='POST'){resumeCount++;phase='canvas_generating';version++;return json(null)}
    if(path===`/api/workflows/${wf}/runs/${run}/stop`&&req.method==='POST'){stopCount++;runStatus='stopped';version++;return json(null)}
    if(path===`/api/workflows/${wf}/runs/${run}/updates`)return json({id:run,version,reset:true,status:runStatus,states:states()})
    if(path===`/api/workflows/${wf}/runs/${run}/outputs`)return json(states())
    if(path===`/api/workflows/${wf}/runs`&&req.method==='POST'){newGenerations++;throw Error('Unexpected generation request')}
    if(path.endsWith('/video-batch')){
      if(req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());batchRequests.push(body)
        assert.equal(body.mode,'canvas_protocol_batch');assert.equal(body.submitAll,undefined);assert.equal(body.retryTarget,undefined)
        batch={id:body.id,mode:body.mode,status:'running',version:1,createdAt:new Date().toISOString(),items:body.nodeIds.map((id,i)=>({nodeId:id,title:'并行视频 '+(i+1),status:'preparing',runId:'cv_batch_'+i,submitted:false,progress:{phase:'canvas_preparing',kind:'indeterminate',label:'视频生成中'}}))}
      }
      return json(batch)
    }
    if(path.endsWith('/video-batch/control')){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString())
      assert.equal(body.action,'stop-item');batch.items=batch.items.map(item=>item.nodeId===body.nodeId?{...item,status:'cancelled',stopRequested:true}:item);batch.version++
      return json(batch)
    }
    if(path.endsWith('/task-defaults'))return json({revision:0,items:{}})
    if(path==='/api/wallet')return json({available:'100',balance:'100',currency:'CNY'})
    if(path.startsWith('/api/')){
      if(req.method!=='GET'&&!path.endsWith('/media-manifest'))throw Error('Unexpected mutation '+path)
      return json([])
    }
    const file=resolve(root,path==='/'?'index.html':path.slice(1))
    assert.ok(file.startsWith(resolve(root)+sep)&&existsSync(file),'Missing static fixture '+path)
    res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.ico':'image/x-icon'})[extname(file)]||'application/octet-stream')
    res.end(readFileSync(file))
  }catch(error){errors.push(error.message);res.statusCode=500;res.end('Fixture error')}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const base=`http://127.0.0.1:${server.address().port}`
const browser=await chromium.launch({channel:'chrome',headless:true})
const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1000}})
await context.addInitScript(({owner,wf})=>{
  if(location.protocol==='about:')return
  localStorage.setItem('mojian-flow-last-wf:user:'+owner,wf)
  if(!localStorage.getItem('mojian-theme'))localStorage.setItem('mojian-theme','dark')
  Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Fixture','SecurityError')}})
},{owner,wf})
const page=await context.newPage();page.setDefaultTimeout(10000)
page.on('pageerror',error=>errors.push(error.message))
page.on('console',message=>{if(message.type()==='error'&&!/Service Worker registration blocked by Playwright/.test(message.text()))errors.push(message.text())})
async function until(fn){for(let i=0;i<160;i++){if(await fn())return;await pause(50)}assert.fail('Timed out waiting for fixture state')}
async function screenshot(name){await page.screenshot({path:resolve(artifacts,name+'.png'),animations:'disabled'})}
async function openConnections(){await page.getByLabel('更多画布操作',{exact:true}).click();await page.getByRole('button',{name:'画布协议连接',exact:true}).click();await page.getByRole('dialog',{name:'画布协议连接',exact:true}).waitFor()}
try{
  await page.goto(base+'/#/storyboard-flow')
  const card=page.locator('[data-node-id="v"]')
  await card.getByRole('button',{name:'选择重试方式',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'选择视频重试方式',exact:true})
  await dialog.getByText('原会话已清理或不可用，请选择重新生成',{exact:true}).waitFor()
  assert.equal(await dialog.getByRole('button',{name:'原节点重试',exact:true}).isEnabled(),false)
  assert.equal(newGenerations+retryCount,0)
  await screenshot('unavailable-dark-desktop')
  checks.push('closed original session gives an explicit reason and disables retry without generating')
  await dialog.getByRole('button',{name:'重新生成',exact:true}).click()
  await until(()=>newGenerations===1)
  assert.equal(retryCount,0)
  checks.push('regenerate uses the ordinary admission endpoint')
  activeId=run;runStatus='failed';phase='canvas_failed';version++;retryAvailable=true
  await page.reload()
  await page.getByRole('button',{name:'编辑视频任务 协议视频',exact:true}).dblclick()
  const editor=page.getByRole('region',{name:'视频任务编辑器',exact:true})
  await editor.locator('[data-video-submit] button').click()
  await dialog.waitFor();await until(()=>dialog.getByRole('button',{name:'原节点重试',exact:true}).isEnabled())
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'})
  checks.push('ordinary editor send opens the same retry choice without resubmitting')
  await page.reload()
  await card.getByRole('button',{name:'选择重试方式',exact:true}).click()
  await until(()=>dialog.getByRole('button',{name:'原节点重试',exact:true}).isEnabled())
  assert.ok((await dialog.innerText()).includes('当前编辑的修改不会用于这次重试'))
  await screenshot('available-dark-desktop')
  await page.setViewportSize({width:440,height:900})
  const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=440&&box.y>=0&&box.height<=900)
  await dialog.getByRole('button',{name:'重新生成',exact:true}).scrollIntoViewIfNeeded()
  await screenshot('available-dark-mobile')
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'})
  checks.push('two choices, original snapshot notice, narrow screen containment and Escape')
  await page.setViewportSize({width:1440,height:1000})
  await page.evaluate(()=>localStorage.setItem('mojian-theme','light'));await page.reload()
  await card.getByRole('button',{name:'选择重试方式',exact:true}).click()
  await until(()=>dialog.getByRole('button',{name:'原节点重试',exact:true}).isEnabled())
  await screenshot('available-light-desktop')
  await page.setViewportSize({width:440,height:900});await screenshot('available-light-mobile')
  await dialog.getByRole('button',{name:'原节点重试',exact:true}).evaluate(button=>{button.click();button.click()})
  await until(()=>retryCount===1)
  assert.equal(newGenerations,1)
  assert.equal(retryCount,1)
  checks.push('double click admits only one original-node retry and never invokes regeneration')
  assert.deepEqual(failure,{stage:'generation_poll',assetStatus:3,taskCode:2})
  assert.ok(statusReads>=3)
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:checks.length,checks,retryCount,newGenerations,statusReads,errors,artifacts,realGeneration:false},null,2))
}finally{uploadRelease?.();await context.close();await browser.close();await new Promise(resolve=>server.close(resolve))}

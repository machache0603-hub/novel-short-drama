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
const artifacts=process.argv.find(arg=>arg.startsWith('--artifacts='))?.slice(12)||resolve(tmpdir(),'mojian-canvas-protocol-ui')
mkdirSync(artifacts,{recursive:true})
const mode={id:'text',name:'文生视频',workflow:'',durationMin:1,durationMax:15,durationDefault:5,promptMax:4000,imageMin:0,imageMax:0,resolutions:[],aspectRatios:['auto','16:9','9:16','1:1','4:3','3:4'],seed:false}
const omni={...mode,id:'omni',name:'全能参考',imageMax:10,videoMax:1,audioMax:0,totalMediaMax:11}
const devices=[{id:'exe',name:'本机辅助程序',runtime:'electron',version:'0.1.3',lastSeen:new Date().toISOString()},{id:'chrome',name:'工作浏览器',runtime:'chrome',version:'0.1.1',lastSeen:new Date().toISOString()}]
const model=device=>({ref:`canvas-protocol:${device.id}:seedance-2.0-fast`,name:`画布协议 · ${device.name} · Seedance 2.0 Fast`,protocol:'doubao-canvas-workspace',source:'personal',ready:true,model:'seedance-2.0-fast',runtime:device.runtime,connectionName:device.name,executionKind:'canvas-protocol',defaultMode:'text',modes:device.id==='exe'?[mode,omni]:[mode]})
const fixtureImage=readFileSync(new URL('../../packages/canvas-protocol/tests/fixtures/reference.png',import.meta.url))
let phase='canvas_review',version=1,runStatus='running',pairCount=0,resumeCount=0,stopCount=0,newGenerations=0
let blockUpload=false,uploadRelease
let uploadedFiles,generationPercent
let batch=null
const batchRequests=[]
const errors=[],checks=[]
let definition={id:wf,name:'画布协议验收',updatedAt:new Date().toISOString(),nodes:[{id:'v',title:'协议视频',role:'video',io:false,x:500,y:280,model:model(devices[0]).ref,input:'固定镜头，纸船漂过平静水面。',instr:'',instructions:'',reads:[],writes:[],video:{mode:'text',durationSec:5,aspectRatio:'16:9'},attachments:[]}],edges:[],groups:[]}
const states=()=>({v:{status:'running',output:'',tokens:0,durationMs:0,videoProgress:uploadedFiles!=null?{phase:'canvas_preparing',kind:'upload',progress:uploadedFiles*100/3,label:`上传素材 ${uploadedFiles}/3`}:{phase,kind:generationPercent!=null?'browser':'indeterminate',progress:generationPercent??0,label:phase==='canvas_review'?'提交结果待核对，请继续原任务':phase==='canvas_generating'?'豆包正在生成':'客户端需要处理'}}})
const detail=()=>({workflow:definition,historyIndexed:true,lastRun:{id:run,status:runStatus,startedAt:new Date().toISOString(),states:states()}})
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
  localStorage.setItem('mojian-theme','dark')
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
  await page.locator('[data-node-id="v"]').waitFor()
  assert.equal(await page.title(),'漫剧造梦场')
  assert.ok((await page.locator('body').innerText()).includes('画布协议验收'))
  assert.equal(await page.locator('vite-error-overlay').count(),0)
  await page.getByRole('button',{name:'继续核对',exact:true}).waitFor()
  checks.push('page identity, meaningful canvas, no framework overlay and paused original task')
  await openConnections()
  const dialog=page.getByRole('dialog',{name:'画布协议连接',exact:true})
  await until(()=>dialog.evaluate(el=>el.contains(document.activeElement)))
  assert.equal(await dialog.getByRole('link',{name:'下载 Windows 安装包'}).getAttribute('href'),'/clients/mojian-canvas-helper-setup.exe')
  assert.equal(await dialog.getByRole('link',{name:'下载 Chrome 桥接扩展'}).getAttribute('href'),'/extensions/doubao-canvas-bridge.zip')
  await dialog.getByText('本机辅助程序',{exact:true}).waitFor();await dialog.getByText('工作浏览器',{exact:true}).waitFor()
  await dialog.getByRole('button',{name:'创建连接码',exact:true}).click()
  await until(async()=>!!await page.getByLabel('连接信息 · 5 分钟有效，仅使用一次').inputValue())
  assert.deepEqual(JSON.parse(await page.getByLabel('连接信息 · 5 分钟有效，仅使用一次').inputValue()),{site:base,code:`${owner}.fixture-1`})
  assert.equal(pairCount,1)
  await screenshot('connections-dark-desktop')
  checks.push('EXE and Chrome downloads, runtime connection list and one-time pairing payload')
  await page.setViewportSize({width:440,height:900})
  const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=440&&box.y>=12&&box.height<=876)
  await dialog.evaluate(el=>{el.scrollTop=0})
  assert.ok(await dialog.getByRole('heading',{name:'画布协议连接',exact:true}).isVisible())
  await screenshot('connections-dark-mobile')
  await dialog.getByRole('button',{name:'完成',exact:true}).scrollIntoViewIfNeeded()
  await screenshot('connections-dark-mobile-footer')
  await dialog.getByRole('button',{name:'完成',exact:true}).focus()
  await page.keyboard.press('Escape');await until(async()=>!await dialog.count())
  checks.push('narrow screen contains dialog and scrollable actions; Escape closes safely')
  await page.setViewportSize({width:1440,height:1000})
  const feedback=page.locator('[data-node-id="v"] [data-task-card-feedback]').first()
  uploadedFiles=0;version++
  await feedback.getByText('上传素材 0/3',{exact:true}).waitFor()
  assert.equal(await feedback.getByRole('progressbar',{name:'上传素材进度'}).getAttribute('value'),'0')
  uploadedFiles=1;version++
  await feedback.getByText('上传素材 1/3',{exact:true}).waitFor()
  assert.ok(Math.abs(Number(await feedback.getByRole('progressbar',{name:'上传素材进度'}).getAttribute('value'))-100/3)<0.001)
  assert.doesNotMatch(await feedback.innerText(),/处理中|豆包|画布协议|阶段进度/)
  await page.locator('[data-node-id="v"]').screenshot({path:resolve(artifacts,'upload-progress-card.png'),animations:'disabled'})
  uploadedFiles=3;version++
  await feedback.getByText('上传素材 3/3',{exact:true}).waitFor()
  assert.equal(await feedback.getByRole('progressbar',{name:'上传素材进度'}).getAttribute('value'),'100')
  assert.equal(await feedback.getByText('已完成',{exact:true}).count(),0)
  uploadedFiles=undefined;phase='canvas_generating';version++
  await feedback.getByText('视频生成中',{exact:true}).waitFor()
  assert.equal(await feedback.getByRole('progressbar',{name:'视频生成进度'}).getAttribute('value'),null)
  assert.doesNotMatch(await feedback.innerText(),/处理中|豆包|画布协议|阶段进度|\d+%/)
  await page.locator('[data-node-id="v"]').screenshot({path:resolve(artifacts,'generation-progress-card.png'),animations:'disabled'})
  generationPercent=37.5;version++
  await feedback.getByText('37.5%',{exact:true}).waitFor()
  assert.equal(await feedback.getByRole('progressbar',{name:'生成进度',exact:true}).getAttribute('value'),'37.5')
  assert.doesNotMatch(await feedback.innerText(),/处理中|豆包|画布协议/)
  await page.locator('[data-node-id="v"]').screenshot({path:resolve(artifacts,'native-generation-progress-card.png'),animations:'disabled'})
  generationPercent=100;version++
  await feedback.getByText('100%',{exact:true}).waitFor()
  assert.equal(await feedback.getByText('已完成',{exact:true}).count(),0)
  generationPercent=37.5;version++
  await feedback.getByText('37.5%',{exact:true}).waitFor()
  await page.setViewportSize({width:440,height:900})
  await page.getByRole('button',{name:'居中显示全部任务',exact:true}).click()
  generationPercent=undefined
  await page.mouse.move(400,600);await page.mouse.down();await page.mouse.move(400,800,{steps:8});await page.mouse.up()
  await until(async()=>{const box=await page.locator('[data-node-id="v"]').boundingBox();return box&&box.x>=70&&box.x+box.width<=440&&box.y>=150&&box.y+box.height<800})
  await screenshot('generation-progress-mobile')
  await page.setViewportSize({width:1440,height:1000})
  await page.getByRole('button',{name:'居中显示全部任务',exact:true}).click()
  phase='canvas_review';version++
  await page.getByRole('button',{name:'继续核对',exact:true}).waitFor()
  checks.push('neutral compact upload counts and indeterminate generation progress without provider branding or duplicate captions; all uploads do not complete the task')
  await page.getByRole('button',{name:'继续核对',exact:true}).click()
  await until(()=>resumeCount===1)
  await until(async()=>!await page.getByRole('button',{name:'继续核对',exact:true}).count())
  assert.equal(newGenerations,0)
  phase='canvas_attention';version++
  await page.getByRole('button',{name:'继续核对',exact:true}).waitFor()
  await screenshot('original-task-recovery')
  await page.getByRole('button',{name:'结束本站等待',exact:true}).click()
  await until(()=>stopCount===1)
  await until(async()=>!await page.getByRole('button',{name:'继续核对',exact:true}).count())
  assert.equal(newGenerations,0)
  checks.push('resume original cv_ job once; stages update; ending waiting never submits generation')
  await page.locator('[data-node-id="v"]').click({position:{x:120,y:50}})
  const selector=page.getByRole('combobox',{name:'视频模型',exact:true})
  await selector.waitFor();await selector.click()
  await page.getByRole('option').filter({hasText:'EXE 辅助程序'}).waitFor()
  await page.getByRole('option').filter({hasText:'Chrome 桥接'}).waitFor()
  await screenshot('model-channel-labels')
  checks.push('model selector distinguishes identical Fast models by EXE and Chrome channels')
  await page.keyboard.press('Escape')
  const modeSelect=page.getByRole('combobox',{name:'视频生成模式',exact:true})
  await modeSelect.click();await page.getByRole('option',{name:'全能参考',exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'上传参考音频',exact:true}).count(),0)
  assert.match(await page.getByLabel('添加参考',{exact:true}).getAttribute('title'),/10 张.*20MB.*1 段.*100MB/)
  await page.getByLabel('视频时长（秒）',{exact:true}).click()
  await page.getByRole('spinbutton',{name:'视频时长数值',exact:true}).fill('15')
  await page.getByRole('spinbutton',{name:'视频时长数值',exact:true}).press('Tab')
  await page.getByLabel('视频时长（秒）',{exact:true}).click()
  await page.getByLabel('添加参考',{exact:true}).click()
  const chooserPending=page.waitForEvent('filechooser')
  await page.getByRole('button',{name:'上传参考内容',exact:true}).click()
  const chooser=await chooserPending
  assert.equal(await chooser.element().getAttribute('accept'),'image/jpeg,image/png,image/webp,video/mp4')
  blockUpload=true
  await chooser.setFiles({name:'reference.png',mimeType:'image/png',buffer:fixtureImage})
  await until(()=>typeof uploadRelease==='function')
  assert.equal(await page.locator('[data-video-submit] button').isDisabled(),true)
  assert.match(await page.locator('[data-video-submit] button').getAttribute('title'),/参考素材正在上传/)
  uploadRelease();blockUpload=false
  await page.getByRole('button',{name:'引用图片 reference.png',exact:true}).waitFor()
  await until(()=>definition.nodes[0].video?.durationSec===15&&definition.nodes[0].attachments?.[0]?.assetId==='ref-image')
  assert.equal(definition.nodes[0].video.aspectRatio,'16:9')
  assert.equal(definition.nodes[0].video.mode,'omni')
  await screenshot('omni-reference-desktop')
  await page.setViewportSize({width:440,height:900});await screenshot('omni-reference-mobile');await page.setViewportSize({width:1440,height:1000})
  checks.push('upgraded client exposes omni, 15 seconds, 16:9, image upload and MP4 support with documented limits; in-flight upload blocks sending')
  await selector.click();await page.getByRole('option').filter({hasText:'Chrome 桥接'}).click()
  await page.getByText('请更新此连接的 EXE 辅助程序或 Chrome 桥接扩展，并保持客户端在线以启用全能参考。',{exact:true}).first().waitFor()
  await page.getByLabel('添加参考',{exact:true}).click()
  assert.equal(await page.getByRole('button',{name:'上传参考内容',exact:true}).isDisabled(),true)
  await page.getByLabel('添加参考',{exact:true}).click()
  await modeSelect.click();assert.equal(await page.getByRole('option',{name:'全能参考',exact:true}).count(),0);await page.keyboard.press('Escape')
  assert.equal(newGenerations,0)
  checks.push('old client stays text-only with update notice; reference editing never submits generation')
  await openConnections()
  await dialog.locator('div').filter({has:page.getByText('工作浏览器',{exact:true})}).filter({has:page.getByRole('button',{name:'解除连接',exact:true})}).last().getByRole('button',{name:'解除连接',exact:true}).click()
  await until(()=>devices.length===1)
  await until(async()=>!await dialog.getByText('工作浏览器',{exact:true}).count())
  checks.push('revoke removes only the selected connection')
  await dialog.getByRole('button',{name:'关闭画布协议连接',exact:true}).click()
  const seed={...definition.nodes[0],model:model(devices[0]).ref,video:{mode:'text',durationSec:15,aspectRatio:'16:9'},attachments:[]}
  definition={...definition,nodes:[{...seed,id:'parallel-a',title:'并行视频 1',x:500,y:280},{...seed,id:'parallel-b',title:'并行视频 2',x:840,y:280}],groups:[{id:'parallel-group',name:'协议并行组',nodeIds:['parallel-a','parallel-b']}]}
  runStatus='stopped';uploadedFiles=undefined;generationPercent=undefined
  await page.reload()
  await page.getByRole('button',{name:'一键发送 协议并行组',exact:true}).click()
  const batchDialog=page.getByRole('dialog',{name:'批量视频任务',exact:true})
  await batchDialog.getByRole('button',{name:'确认提交生成',exact:true}).waitFor()
  assert.equal(await batchDialog.getByText('失败自动重试',{exact:true}).count(),0)
  await batchDialog.getByRole('button',{name:'确认提交生成',exact:true}).click()
  await until(()=>batchRequests.length===1)
  assert.deepEqual(batchRequests[0].nodeIds,['parallel-a','parallel-b'])
  await batchDialog.getByRole('button',{name:'关闭批量任务',exact:true}).click()
  await page.locator('[data-node-id="parallel-a"]').getByRole('button',{name:'取消此项',exact:true}).waitFor()
  assert.equal(await page.locator('[data-node-id="parallel-a"]').getByText('准备素材与提示词',{exact:true}).count(),0)
  batch.items=batch.items.map((item,i)=>({...item,status:'running',submitted:true,progress:{phase:'canvas_generating',kind:'browser',progress:i?62.5:37.5,label:'视频生成中'}}));batch.version++
  await page.locator('[data-node-id="parallel-a"]').getByText('37.5%',{exact:true}).waitFor()
  await page.locator('[data-node-id="parallel-b"]').getByText('62.5%',{exact:true}).waitFor()
  await screenshot('batch-independent-percentages')
  checks.push('protocol batch has its own request mode, no native submit-all or retry flags, and independent original-node percentages')
  await page.reload()
  await page.locator('[data-node-id="parallel-a"]').getByText('37.5%',{exact:true}).waitFor()
  await page.locator('[data-node-id="parallel-b"]').getByText('62.5%',{exact:true}).waitFor()
  assert.equal(batchRequests.length,1)
  checks.push('refresh restores both batch projections without selecting one running task or posting generation again')
  await page.getByRole('button',{name:'批量设置 协议并行组',exact:true}).click()
  await batchDialog.getByRole('button',{name:'结束本站等待 并行视频 1',exact:true}).click()
  await until(()=>batch.items[0].status==='cancelled')
  await batchDialog.getByRole('button',{name:'关闭批量任务',exact:true}).click()
  await page.locator('[data-node-id="parallel-b"]').getByText('62.5%',{exact:true}).waitFor()
  assert.equal(newGenerations,0);assert.equal(batchRequests.length,1)
  checks.push('ending one protocol batch item leaves the other original task generating')
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:checks.length,checks,errors,environment:{base,viewports:['1440x1000','440x900'],browser:'Chrome headless',reason:'Browser plugin not available'},artifacts},null,2))
}finally{uploadRelease?.();await context.close();await browser.close();await new Promise(resolve=>server.close(resolve))}

// Browser plugin unavailable; exercise the built UI with isolated fixture APIs.
// No real models, browser extensions, production accounts or paid generation.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'
import { verifyBatchPromptImport } from './batch-prompt-import.checks.mjs'

const root=fileURLToPath(new URL('../dist',import.meta.url)),id='wf_batch_fixture',owner=99894
const model={ref:'browser:fixture:seedance-2.0-fast',name:'豆包个人账号 · 测试 · Seedance 2.0 Fast',source:'personal',protocol:'doubao-browser',model:'seedance-2.0-fast',ready:true,defaultMode:'omni',modes:[{id:'omni',name:'全能参考',durationMin:5,durationMax:15,durationOptions:[5,10,15],durationDefault:15,imageMin:0,imageMax:9,resolutions:['720p'],aspectRatios:['16:9','9:16','1:1']}]}
let workflow={id,name:'批量测试画布',updatedAt:'2026-11-09T00:00:00Z',nodes:[],edges:[],groups:[]},batch=null,saveMode='ok',holdSubmit=false,releaseSubmit,holdBatch=false,releaseBatch
const errors=[],checks=[],posts=[],saves=[],controls=[]
let singleRun=null,singlePolls=0,loseControlResponse=false,singleStops=0
const artifacts=process.argv.find(s=>s.startsWith('--artifacts='))?.slice(12)
if(artifacts)mkdirSync(artifacts,{recursive:true})
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname
  const json=data=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({code:0,data}))}
  const body=async()=>{const chunks=[];for await(const b of req)chunks.push(b);return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
  if(path.endsWith('/events')&&req.method==='GET'){res.setHeader('Content-Type','text/event-stream');res.end(': isolated fixture\n\n');return}
  if(path===`/api/workflows/${id}`&&req.method==='PUT'){
   const data=await body();saves.push(data)
   if(saveMode!=='ok'){res.statusCode=400;res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({code:60023,message:'图片任务版本状态异常，请刷新画布；仍失败请联系客服并提供任务编号'}))}
   workflow={...workflow,...data};return json(null)
  }
  if(path===`/api/workflows/${id}/video-batch`){
   if(req.method==='GET'){const snapshot=structuredClone(batch);if(holdBatch){holdBatch=false;await new Promise(resolve=>{releaseBatch=resolve})}return json(snapshot)}
   const data=await body();posts.push(data)
   if(batch?.id!==data.id)batch={id:data.id,version:1,status:'running',mode:data.mode,phase:'preparing',createdAt:'2026-11-09T00:00:00Z',items:data.nodeIds.map(nodeId=>({nodeId,title:workflow.nodes.find(n=>n.id===nodeId).title,status:'queued'}))}
   if(holdSubmit)await new Promise(resolve=>{releaseSubmit=resolve})
   return json(batch)
  }
  if(path===`/api/workflows/${id}/video-batch/control`){
   const data=await body();controls.push(data);assert.equal(data.id,batch.id)
   batch={...batch,version:batch.version+1,status:({pause:'paused',resume:'running',cancel:'cancelled','stop-item':'paused'})[data.action],message:'隔离验收批次'}
   if(data.action==='cancel')batch.items=batch.items.map(i=>i.status==='queued'?{...i,status:'cancelled'}:i)
   if(data.action==='stop-item')batch.items=batch.items.map(i=>i.nodeId===data.nodeId?{...i,status:'cancelled',stopRequested:true}:i)
   if(loseControlResponse){loseControlResponse=false;req.socket.destroy();return}
   return json(batch)
  }
  if(singleRun&&path===`/api/workflows/${id}/runs/${singleRun.id}/stop`&&req.method==='POST'){
   singleStops++;singleRun={...singleRun,status:'stopped',states:Object.fromEntries(Object.keys(singleRun.states).map(nodeId=>[nodeId,{status:'idle',output:'',tokens:0,durationMs:0}]))};return json(null)
  }
  if(path.startsWith('/api/')){
   if(req.method!=='GET'&&!path.endsWith('/media-manifest'))throw Error('Unexpected mutation '+path)
   if(path==='/api/users/me')return json({id:owner,nickname:'隔离验收',role:'user'})
   if(path==='/api/workflows')return json([{id,name:workflow.name,nodeCount:workflow.nodes.length,updatedAt:workflow.updatedAt}])
   if(path===`/api/workflows/${id}`||path===`/api/workflows/${id}/canvas`)return json({workflow,historyIndexed:true,...(singleRun?{lastRun:singleRun}:{})})
   if(singleRun&&path===`/api/workflows/${id}/runs/${singleRun.id}/updates`){singlePolls++;return json({...singleRun,version:singlePolls,reset:false})}
   if(path.endsWith('/video-models'))return json({list:[model],protocols:[]})
   if(path.endsWith('/image-models'))return json({list:[]})
   if(path.endsWith('/task-defaults'))return json({revision:0,items:{}})
   if(path==='/api/wallet')return json({available:'100',balance:'100',currency:'CNY'})
   return json([])
  }
  const relative=path==='/'?'index.html':path.slice(1),file=resolve(root,relative)
  assert.ok(file.startsWith(resolve(root)+sep)&&existsSync(file))
  res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.ico':'image/x-icon'})[extname(file)]||'application/octet-stream')
  const origin=process.argv.find(s=>s.startsWith('--static-origin='))?.slice(16)
  if(origin){const response=await fetch(`${origin}/${relative}`);assert.equal(response.status,200);res.end(Buffer.from(await response.arrayBuffer()))}
  else res.end(readFileSync(file))
 }catch(e){errors.push(e.message);res.statusCode=500;res.end('Fixture error')}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const base=`http://127.0.0.1:${server.address().port}`
const browser=await chromium.launch({channel:'chrome',headless:true})
const context=await browser.newContext({viewport:{width:1440,height:1000}})
await context.addInitScript(({id,owner})=>{
 if(location.protocol==='about:')return
 localStorage.setItem('mojian-theme','dark');localStorage.setItem('mojian-flow-last-wf:user:'+owner,id)
 Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Fixture cold read','SecurityError')}})
},{id,owner})
const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message))
page.on('console',m=>{if(['error','warning'].includes(m.type())&&!(/Failed to load resource.*400/.test(m.text())&&m.location().url.includes('/api/workflows/'+id)))errors.push(m.type()+': '+m.text())})
async function until(fn){for(let i=0;i<200;i++){if(await fn())return;await pause(50)}assert.fail('Timed out waiting for fixture')}
const modal=()=>page.getByRole('dialog',{name:'批量视频任务',exact:true})
const btn=name=>modal().getByRole('button',{name,exact:true})
async function openCreate(){
 // 刷新后先等画布载入，再在空白处右键打开新建批量任务。
 if(workflow.nodes.length)await page.locator('[data-node-id]').first().waitFor()
 await page.mouse.click(300,150,{button:'right'});await page.getByRole('menuitem',{name:'批量视频任务'}).click();await modal().waitFor()
}
const groupName=()=>workflow.groups[0].name
async function open(){await page.getByRole('button',{name:`批量设置 ${groupName()}`,exact:true}).click();await modal().waitFor()}
async function shot(name){if(artifacts)await page.screenshot({path:resolve(artifacts,name+'.png')})}
try{
 await page.goto(base+'/#/storyboard-flow');await page.locator('[aria-label="画布顶部工具栏"]').waitFor();assert.equal(await page.getByRole('button',{name:/新建批量任务|^批量任务/}).count(),0);await openCreate();assert.equal(await page.title(),'漫剧造梦场');assert.ok(page.url().endsWith('#/storyboard-flow'))
 await modal().getByRole('combobox',{name:'批量视频模型',exact:true}).click()
 await page.getByRole('option',{name:/Seedance 2\.0 Fast/}).click()
 await modal().getByRole('spinbutton',{name:'批量视频时长'}).fill('10')
 await btn('创建到画布').click()
 await until(async()=>await modal().locator('tbody tr').count()===100)
 await until(()=>workflow.nodes.length===100)
 await modal().getByRole('heading',{name:`批量设置 · ${groupName()}`}).waitFor()
 assert.deepEqual(workflow.nodes.map(n=>n.title),Array.from({length:100},(_,i)=>String(i+1)))
 assert.equal(workflow.groups[0].nodeIds.length,100)
 assert.ok(workflow.nodes.every(n=>n.role==='video'&&n.model===model.ref&&n.video.durationSec===10))
 assert.equal(await modal().getByRole('checkbox',{name:'失败自动重试'}).isChecked(),true)
 await modal().getByRole('checkbox',{name:'失败自动重试'}).uncheck()
 checks.push('100 ordinary canvas nodes, numeric names, group order and shared model parameters')
 await btn('关闭批量任务').click()
 const layout=await page.evaluate(id=>{const header=document.querySelector('[data-group-id] foreignObject').getBoundingClientRect(),label=document.querySelector(`[data-node-id="${id}"] [data-node-label]`).getBoundingClientRect(),frame=document.querySelector('[data-group-id] rect').getBoundingClientRect();return {header:header.bottom,label:label.top,frameLeft:frame.left,labelLeft:label.left}},workflow.nodes[0].id)
 assert.ok(layout.header<=layout.label,`group header covers task title: ${JSON.stringify(layout)}`);assert.ok(layout.frameLeft<layout.labelLeft)
 await page.getByRole('button',{name:`一键发送 ${groupName()}`,exact:true}).waitFor()
 checks.push('creating a batch switches the window to that batch; its header sits above first-row titles with its own settings and send')
 await page.keyboard.press('Control+z');await until(()=>workflow.nodes.length===0)
 await page.keyboard.press('Control+Shift+z');await until(()=>workflow.nodes.length===100);assert.equal(workflow.groups[0].nodeIds.length,100);await open()
 checks.push('bulk creation is one undo/redo step including its group')
 const promptBox=modal().getByRole('textbox',{name:'批量提示词',exact:true})
 await promptBox.fill('数量不足');await btn('按顺序导入所选任务').click()
 await modal().getByRole('alert').filter({hasText:'需要 100 条'}).waitFor()
 assert.ok(workflow.nodes.every(n=>!n.input))
 const prompts=Array.from({length:100},(_,i)=>`镜头${i+1}的提示词\n第二行`)
 await modal().getByLabel('导入提示词文件').setInputFiles({name:'prompts.txt',mimeType:'text/plain',buffer:Buffer.from('\uFEFF'+prompts.join('\r\n===任务===\r\n'),'utf8')})
 await until(async()=>(await promptBox.inputValue()).includes('镜头100'))
 await btn('按顺序导入所选任务').click();await until(()=>workflow.nodes[99].input===prompts[99])
 assert.ok(workflow.nodes.every((n,i)=>n.videoInputOverride===prompts[i]))
 await shot('batch-dark-100')
 await modal().getByRole('spinbutton',{name:'批量视频时长'}).fill('6');await btn('应用到所选任务').click()
 await btn('检查并提交 100 项').click();assert.equal(await btn('全部准备后自动发送').isDisabled(),true)
 assert.equal(posts.length,0);await btn('返回检查').click()
 await modal().getByRole('spinbutton',{name:'批量视频时长'}).fill('5');await btn('应用到所选任务').click()
 checks.push('UTF-8 multiline prompt import in order, atomic mismatch rejection and model-specific parameter validation')
 // Failed save must keep every draft and must not admit any batch.
 saveMode='invalid';await modal().getByRole('spinbutton',{name:'批量视频时长'}).fill('15');await btn('应用到所选任务').click()
 await btn('检查并提交 100 项').click();await btn('全部准备后自动发送').click()
 await modal().getByRole('alert').filter({hasText:'画布保存失败'}).waitFor();assert.equal(posts.length,0)
 assert.equal(await modal().locator('tbody tr').count(),100)
 saveMode='ok';holdSubmit=true;await btn('全部准备后自动发送').click();await until(()=>posts.length===1)
 assert.equal(await btn('正在保存并提交…').isDisabled(),true)
 await page.keyboard.press('Escape');assert.equal(await modal().count(),1)
 releaseSubmit();holdSubmit=false
 await btn('暂停后续任务').waitFor();assert.equal(posts.length,1)
 assert.deepEqual(posts[0].nodeIds,workflow.nodes.map(n=>n.id));assert.equal(posts[0].previousId,'')
 assert.equal(posts[0].mode,'doubao_prepare_all')
 assert.equal(posts[0].retryTarget,0);assert.equal(posts[0].submitAll,true)
 checks.push('save failure never submits; pending confirmation blocks duplicate submit and premature close')
 await btn('关闭批量任务').click();await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).getByText('等待准备',{exact:true}).waitFor();await open()
 checks.push('queue status is visible on the existing canvas task card')
 await btn('关闭批量任务').click()
 await page.getByRole('button',{name:new RegExp(`^查看进度 ${groupName()}`)}).waitFor()
 assert.equal(await page.getByRole('button',{name:`一键发送 ${groupName()}`,exact:true}).count(),0)
 await page.getByRole('button',{name:`暂停批次 ${groupName()}`,exact:true}).click();await until(()=>batch.status==='paused')
 await page.getByRole('button',{name:`继续批次 ${groupName()}`,exact:true}).click();await until(()=>batch.status==='running')
 await page.getByRole('button',{name:`暂停批次 ${groupName()}`,exact:true}).waitFor()
 checks.push('active batch header shows progress, pause and resume without opening the window')
 await open()
 const originalItems=structuredClone(batch.items)
 batch={...batch,version:batch.version+1,items:batch.items.map((item,i)=>i===0?{...item,status:'prepared',prepared:true}:i===1?{...item,status:'attention',message:'视频节点创建结果待核对，尚未提交生成；请保留原画布后继续检查'}:i<5?{...item,status:'preparing'}:item)}
 await btn('关闭批量任务').click();await page.reload()
 await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).getByText('已准备，等待整批核对',{exact:true}).waitFor()
 await page.locator(`[data-node-id="${workflow.nodes[1].id}"]`).getByText('准备需要处理',{exact:true}).waitFor()
 assert.equal(await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).getByText(/视频节点创建结果待核对/).count(),0)
 await shot('batch-independent-status')
 await open();assert.ok((await modal().innerText()).includes('待处理 1'))
 assert.match(await modal().innerText(),/已准备 1\/100 · 正在准备 3 项 · 等待 95 项/)
 await shot('batch-concurrent-preparation')
 batch={...batch,version:batch.version+1,items:originalItems}
 checks.push('one failed preparation keeps other cards distinct and unsubmitted, with a per-item notice and summary')
 holdBatch=true;await until(()=>!!releaseBatch)
 await btn('暂停后续任务').click();await btn('继续剩余任务').waitFor();releaseBatch();await pause(250)
 assert.equal(await btn('继续剩余任务').count(),1)
 checks.push('late running snapshot cannot overwrite a newer pause response')
 const originalID=batch.id
 assert.equal(await modal().getByRole('spinbutton',{name:'批量任务数量'}).count(),0)
 await modal().getByRole('textbox',{name:'分段表达式',exact:true}).fill('镜头.+')
 await btn('关闭批量任务').click();await openCreate()
 assert.equal(await modal().getByRole('textbox',{name:'分段表达式',exact:true}).inputValue(),'===任务===')
 await modal().getByRole('spinbutton',{name:'批量任务数量'}).fill('12')
 await modal().getByRole('textbox',{name:'起始编号',exact:true}).fill('070')
 await modal().getByRole('textbox',{name:'名称前缀',exact:true}).fill('镜头')
 await modal().getByRole('spinbutton',{name:'每行任务数量'}).fill('4')
 await btn('关闭批量任务').click();await page.reload();await openCreate()
 assert.equal(await modal().getByRole('spinbutton',{name:'批量任务数量'}).inputValue(),'12')
 assert.equal(await modal().getByRole('textbox',{name:'起始编号',exact:true}).inputValue(),'070')
 assert.equal(await modal().getByRole('textbox',{name:'名称前缀',exact:true}).inputValue(),'镜头')
 assert.equal(await modal().getByRole('spinbutton',{name:'每行任务数量'}).inputValue(),'4')
 assert.equal(await modal().getByRole('button',{name:/检查并提交/}).count(),0)
 await btn('关闭批量任务').click();await open();await btn('继续剩余任务').waitFor()
 assert.equal(batch.id,originalID);assert.equal(posts.length,1)
 assert.equal(await modal().getByRole('spinbutton',{name:'批量视频时长'}).inputValue(),'15')
 assert.equal(await modal().getByRole('checkbox',{name:'失败自动重试'}).isChecked(),false)
 assert.equal(await modal().getByRole('textbox',{name:'分段表达式',exact:true}).inputValue(),'镜头.+')
 checks.push('create-window count/start/prefix/columns and per-batch parameters and delimiter rules survive refresh separately')
 await shot('batch-paused-controls')
 await modal().getByRole('button',{name:/^分段预览/}).click()
 assert.equal(await btn('取消尚未提交').isVisible(),true);assert.equal(await btn('继续剩余任务').isVisible(),true)
 await btn('关闭批量任务').click()
 const firstCard=page.locator(`[data-node-id="${workflow.nodes[0].id}"]`)
 await firstCard.getByRole('button',{name:'取消此项',exact:true}).click()
 await until(()=>batch.items[0].status==='cancelled');assert.equal(batch.status,'paused')
 await until(async()=>await firstCard.getByText('批次已暂停',{exact:true}).count()===0)
 await open();await btn('继续剩余任务').waitFor()
 checks.push('queued card can cancel one item, clears paused state, leaves remaining paused and controls visible on either preview')
 await btn('继续剩余任务').click();await btn('暂停后续任务').waitFor()
 assert.equal(batch.items[0].status,'cancelled');assert.equal(batch.id,originalID)
 loseControlResponse=true
 await btn('取消尚未提交').click();await until(()=>batch.status==='cancelled')
 assert.ok(batch.items.every(i=>i.status==='cancelled'))
 await until(async()=>await btn('检查并提交 100 项').isEnabled())
 assert.equal(await modal().getByRole('alert').count(),0)
 assert.equal(await modal().getByRole('textbox',{name:'分段表达式',exact:true}).inputValue(),'镜头.+')
 checks.push('lost cancellation reply is reconciled without another POST; cancellation keeps all settings and drafts')
 await btn('重置批量设置').click()
 assert.equal(await modal().getByRole('checkbox',{name:'失败自动重试'}).isChecked(),true)
 assert.equal(await modal().getByRole('textbox',{name:'分段表达式',exact:true}).inputValue(),'===任务===')
 assert.ok(workflow.nodes.every((n,i)=>n.input===prompts[i]));assert.equal(workflow.nodes.length,100)
 await btn('检查并提交 100 项').click();await btn('全部准备后自动发送').click();await until(()=>posts.length===2)
 assert.notEqual(posts[1].id,posts[0].id);assert.equal(posts[1].previousId,posts[0].id)
 assert.equal(posts[1].retryTarget,1)
 checks.push('per-item retry defaults on, can be disabled, reaches submit-all payload, survives refresh and resets explicitly')
 checks.push('refresh preserves paused batch; resume keeps original ID; a new intentional batch after cancel gets a new ID')
 await btn('暂停后续任务').waitFor();await btn('关闭批量任务').click()
 await page.getByRole('button',{name:`取消批次 ${groupName()}`,exact:true}).click();await pause(300);assert.equal(batch.status,'running')
 await page.getByRole('button',{name:`确认取消批次 ${groupName()}`,exact:true}).click();await until(()=>batch.status==='cancelled')
 await page.getByRole('button',{name:`一键发送 ${groupName()}`,exact:true}).waitFor()
 checks.push('group header cancel needs a confirming second click, then the header returns to settings and send')
 await open();await shot('batch-queue-dark')
 // The actual canvas renders the same ordinary node IDs, not a separate list-only workspace.
 await btn('关闭批量任务').click();await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).waitFor()
 await shot('batch-group-actions')
 await page.getByRole('button',{name:`批量设置 ${workflow.groups[0].name}`,exact:true}).click();await modal().waitFor()
 await modal().getByRole('heading',{name:`批量设置 · ${groupName()}`}).waitFor();assert.equal(await modal().getByRole('spinbutton',{name:'批量任务数量'}).count(),0)
 await btn('关闭批量任务').click()
 await page.getByRole('button',{name:`一键发送 ${workflow.groups[0].name}`,exact:true}).click()
 await btn('全部准备后自动发送').waitFor();assert.equal(posts.length,2)
 await btn('返回检查').click();await btn('关闭批量任务').click()
 checks.push('group settings and send entries survive closing the dialog; send opens a complete batch review without another POST')
 batch={...batch,version:batch.version+1,status:'done',items:batch.items.map((item,i)=>i<2?{...item,status:'failed',runId:`old-${i}`,message:'本任务内容检查未通过'}:item)}
 await page.reload()
 for(const n of workflow.nodes.slice(0,2))await page.locator(`[data-node-id="${n.id}"]`).getByText('视频生成失败',{exact:true}).waitFor()
 singleRun={id:'run_after_batch',status:'running',startedAt:'2026-11-10T02:00:00Z',states:{[workflow.nodes[0].id]:{status:'running',output:'',tokens:0,durationMs:0,videoProgress:{phase:'generating',kind:'browser',progress:46}}}}
 await page.reload();await pause(6500)
 assert.ok(singlePolls>=5,`finished batch cancelled later polling: ${singlePolls}`)
 assert.equal(await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).getByText('视频生成失败',{exact:true}).count(),0)
 checks.push('batch failures stay on their own cards; completed batch polling cannot cancel a later single task or overwrite its state')
 singleRun={id:'br_after_batch',status:'running',startedAt:'2026-11-10T03:00:00Z',states:{[workflow.nodes[0].id]:{status:'running',output:'',tokens:0,durationMs:0,videoProgress:{phase:'browser_disconnected',kind:'stage',progress:10}}}}
 await page.reload()
 // 顶栏已无停止按钮；删除运行中的单项任务块先弹窗确认，取消则保留任务块且不发出删除保存。
 await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).getByRole('button',{name:'结束本次任务',exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'停止',exact:true}).count(),0)
 const savesBeforeDelete=saves.length
 await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).click({button:'right',position:{x:10,y:10}})
 await page.getByRole('menuitem',{name:/^删除(任务块|节点)$/}).click()
 const deleteDialog=page.getByRole('dialog',{name:'确认删除运行中的任务'})
 await deleteDialog.waitFor();assert.match(await deleteDialog.innerText(),/正在生成/)
 await deleteDialog.getByRole('button',{name:'取消',exact:true}).click();await deleteDialog.waitFor({state:'detached'});await pause(1500)
 assert.equal(await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).count(),1)
 assert.ok(saves.slice(savesBeforeDelete).every(body=>!(body.deletedNodeIds||[]).length))
 checks.push('no canvas-wide stop button; deleting a running single task asks first and cancelling keeps it')
 await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).getByRole('button',{name:'结束本次任务',exact:true}).click()
 await until(()=>singleStops===1)
 checks.push('an ended batch does not intercept the stop control of a later individual browser task')
 singleRun=null;batch={...batch,version:batch.version+1,status:'cancelled',items:batch.items.map(i=>({...i,status:'cancelled'}))};await page.reload()
 await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).waitFor()
 assert.ok(await page.locator('[data-node-id]').count()>0)
 // 已取消批次只剩“待核对”项（其任务块已删除）：画布不再显示无效的停止，发送说明原因，可一键结束等待。
 batch={...batch,version:batch.version+1,status:'cancelled',items:[{nodeId:'deleted-node',title:'已删除',status:'review',submitted:true,message:'执行窗口已关闭或无法确认'}]}
 await page.reload();await page.locator(`[data-node-id="${workflow.nodes[0].id}"]`).waitFor();await pause(3500)
 assert.equal(await page.getByRole('button',{name:'停止',exact:true}).count(),0)
 assert.equal(await page.getByRole('button',{name:`一键发送 ${groupName()}`,exact:true}).isDisabled(),true)
 await open();await btn('结束上一批待核对的 1 项等待').click()
 await until(()=>controls.at(-1)?.action==='stop-item'&&controls.at(-1).nodeId==='deleted-node');assert.equal(posts.length,2)
 await btn('关闭批量任务').click()
 batch={...batch,version:batch.version+1,status:'cancelled',items:[{nodeId:'deleted-node',title:'已删除',status:'cancelled'}]};await page.reload()
 await page.getByRole('button',{name:`一键发送 ${groupName()}`,exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:`一键发送 ${groupName()}`,exact:true}).isEnabled(),true)
 checks.push('a cancelled batch with only review leftovers does not mark the canvas running; ending the wait is one explicit click and unblocks sending')
 // 缩小后单击空白画布（含 1px 抖动）不得切换合成层或移动画布，否则大画布会整片重绘闪烁；真正拖动仍临时合成。
 for(let i=0;i<6;i++)await page.getByRole('button',{name:'缩小',exact:true}).click()
 await pause(500)
 const watchWorld=()=>page.evaluate(()=>{const world=document.querySelector('[data-node-id]').closest('[style*="scale("]');window.__worldToggles=0;window.__worldTransform=world.style.transform;new MutationObserver(list=>{window.__worldToggles+=list.filter(m=>m.attributeName==='data-view-moving').length}).observe(world,{attributes:true});return world.style.transform})
 const worldState=()=>page.evaluate(()=>({toggles:window.__worldToggles,transform:document.querySelector('[data-node-id]').closest('[style*="scale("]').style.transform}))
 const before=await watchWorld()
 await page.mouse.move(250,880);await page.mouse.down();await page.mouse.move(251,881);await page.mouse.up();await pause(400)
 const clicked=await worldState()
 assert.equal(clicked.toggles,0,`click toggled canvas compositing ${clicked.toggles} times`);assert.equal(clicked.transform,before)
 await page.mouse.move(250,880);await page.mouse.down();await page.mouse.move(300,860,{steps:5});await page.mouse.up();await pause(400)
 const dragged=await worldState()
 assert.ok(dragged.toggles>0&&dragged.transform!==before,'real drag must still pan with a temporary layer')
 checks.push('zoomed-out click on blank canvas does not recomposite or shift the canvas; real drags still pan')
 await page.keyboard.press('Control+k');await page.getByRole('option',{name:'切换到浅色模式',exact:true}).click();await open();await shot('batch-light')
 await page.setViewportSize({width:390,height:844});await shot('batch-mobile')
 assert.ok(await modal().evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().left>=0))
 checks.push('ordinary canvas cards remain usable; dark/light and narrow layout fit the viewport')
 await verifyBatchPromptImport({page,modal,btn,until,shot,checks,open,getWorkflow:()=>workflow,getPostCount:()=>posts.length})
 assert.deepEqual(errors.filter(e=>!e.includes('net::ERR_EMPTY_RESPONSE')),[])
 console.log(JSON.stringify({ok:true,checks,nodes:workflow.nodes.length,submissions:posts.length,controls:controls.map(c=>c.action),errors},null,2))
}catch(e){await shot('failure');console.error(await page.locator('body').innerText());throw e}
finally{await browser.close();await new Promise(resolve=>server.close(resolve))}

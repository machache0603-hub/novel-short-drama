// 本地 HTTP 夹具：不接入真实账号，不发起生成。可传 CANVAS_BASELINE_DIST 对比旧构建。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import ts from 'typescript'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
const out = process.env.CANVAS_QA_OUTPUT || resolve(tmpdir(), 'canvas-startup-qa')
mkdirSync(out, { recursive: true })
const poster = readFileSync(resolve(root, 'examples/task-state-image.svg'))
const now = '2026-11-08T01:00:00Z', owner = 99893
const attachment = id => ({ assetId:id, name:id+'.png', kind:'img', mime:'image/png', size:15*1024*1024 })
const wf = { id:'wf_startup_qa', name:'大画布刷新验收', updatedAt:now, edges:[], groups:[], nodes:[] }
for (let i=0; i<100; i++) {
  const versions = Array.from({length:10}, (_,j)=>({ id:`v-${i}-${j}`, source:'generated', createdAt:now,
    attachment:attachment(`a-${i}-${j}`), prompt:`历史 ${i}/${j}\n\n  特殊字符\t`+'历史生成提示词\n'.repeat(500),
    model:'image:qa', params:{resolution:'2K',quality:'high',aspectRatio:'16:9'}, references:[attachment('reference')] }))
  wf.nodes.push({ id:'image-'+i, title:'人物 '+i, role:'image', x:(i%10)*320+100, y:Math.floor(i/10)*240+130, model:'image:qa',
    input:'',instructions:'',reads:[],writes:[],image:{prompt:`当前草稿 ${i}\n\n  缩进\t搜索关键字`,resolution:'2K',aspectRatio:'16:9',quality:'high',references:[]},
    attachments:[versions[9].attachment],imageCurrentId:versions[9].id,imageHistory:versions })
}
let denied=false, listEmpty=false, catalogDelay=0, useBaseline=false, calls=[], errors=[]
const metrics=[], checks=[]
function snapshot() {
  const workflow=structuredClone(wf)
  for(const n of workflow.nodes) for(const v of n.imageHistory){ delete v.prompt;delete v.model;delete v.params;delete v.references;v.snapshotTruncated=true }
  return { workflow, historyIndexed:true }
}
const server=createServer(async(req,res)=>{
 const u=new URL(req.url,'http://localhost'),p=u.pathname
 const call={path:p,method:req.method,status:200,bytes:0,at:Date.now()};calls.push(call)
 const json=(data,status=200)=>{call.status=status;res.statusCode=status;res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');const body=JSON.stringify({code:status===200?0:60001,data,message:status===200?'':'画布不存在'});call.bytes=Buffer.byteLength(body);res.end(body)}
 if(p.startsWith('/api/')){
  if(p==='/api/users/me')return json({id:owner,nickname:'首屏验收',role:'user'})
  if(p==='/api/workflows')return json(listEmpty?[]:[{id:wf.id,name:wf.name,nodeCount:wf.nodes.length,updatedAt:now}])
  if(p==='/api/workflows/'+wf.id+'/canvas'){
   if(denied)return json(null,404)
   const data=snapshot(),etag='"canvas-v1-'+createHash('sha256').update(JSON.stringify(data)).digest('hex')+'"'
   res.setHeader('ETag',etag)
   if(req.headers['if-none-match']===etag){call.status=304;res.statusCode=304;return res.end()}
   return json(data)
  }
  if(p==='/api/workflows/'+wf.id){
   if(req.method==='PUT'){
    let body='';for await(const part of req)body+=part
    const incoming=JSON.parse(body),full=new Map(wf.nodes.flatMap(n=>n.imageHistory).map(v=>[v.id,v]))
    for(const n of incoming.nodes) n.imageHistory=n.imageHistory?.map(v=>v.snapshotTruncated?full.get(v.id):v)
    Object.assign(wf,incoming);return json(null)
   }
   return denied?json(null,404):json({workflow:wf})
  }
  const match=p.match(/\/nodes\/([^/]+)\/results\/([^/]+)$/)
  if(match){const n=wf.nodes.find(n=>n.id===match[1]);const v=n?.imageHistory.find(v=>v.id===match[2]);return v?json({id:n.id,role:n.role,imageHistory:[v]}):json(null,404)}
  if(p==='/api/workflows/models'||p==='/api/workflows/video-models'||p==='/api/workflows/templates'){
   await new Promise(r=>setTimeout(r,catalogDelay))
   return json(p.endsWith('video-models')?{list:[],protocols:[]}:[])
  }
  if(p==='/api/workflows/task-defaults')return json({revision:0,items:{}})
  if(p==='/api/workflows/image-models')return json({list:[{ref:'image:qa',name:'测试图片模型',ready:true,capabilities:{resolutions:['2K'],aspectRatios:['16:9'],qualities:['high'],defaultResolution:'2K',defaultQuality:'high',maxReferences:9}}]})
  if(p.endsWith('/image-generation'))return json(wf.nodes.find(n=>p.includes('/nodes/'+n.id+'/')))
  if(p.endsWith('/history'))return json(Array.from({length:10},(_,i)=>({id:'run-'+i,status:'done',startedAt:now,nodeCount:100})))
  if(p.includes('/history/'))return json({id:p.split('/').at(-1),status:'done',startedAt:now,states:{}})
  if(p==='/api/wallet')return json({available:'100',balance:'100',currency:'CNY',entries:[],charges:[]})
  if(p==='/api/assets/media-manifest')return json({ownerId:owner,assets:(u.searchParams.get('ids')||'').split(',').map(id=>({id,version:'v1',kind:'img',mime:'image/png',size:15*1024*1024}))})
  if(p.endsWith('/preview')){res.setHeader('X-Asset-Version','v1');res.setHeader('Content-Type','image/svg+xml');call.bytes=poster.length;return res.end(poster)}
  if(['/api/presets/characters','/api/assets/download-states'].includes(p))return json([])
  return json(null,404)
 }
 const source=useBaseline?process.env.CANVAS_BASELINE_DIST:root
 const file=resolve(source,'.'+(p==='/'?'/index.html':p))
 if(!file.startsWith(resolve(source))||!existsSync(file)){res.statusCode=404;return res.end()}
 res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.webm':'video/webm','.ico':'image/x-icon'})[extname(file)]||'application/octet-stream')
 res.end(readFileSync(file))
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url='http://127.0.0.1:'+server.address().port+'/#/storyboard-flow'
const browser=await chromium.launch({channel:'chrome',headless:true})
async function context(disableDB=false){
 const c=await browser.newContext({viewport:{width:1440,height:1000}})
 await c.addInitScript(({owner,id,disableDB})=>{
  localStorage.setItem('mojian-theme','dark');localStorage.setItem('mojian-flow-last-wf:user:'+owner,id)
  localStorage.setItem('mojian-flow-viewport-v2:'+id,JSON.stringify({version:1,center:{x:720,y:460},zoom:1}))
  if(disableDB)Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('blocked','SecurityError')}})
 },{owner,id:wf.id,disableDB})
 return c
}
async function cached(page){return page.evaluate(()=>new Promise(resolve=>{const r=indexedDB.open('mojian-canvas-snapshots-v1',1);r.onsuccess=()=>{const db=r.result;if(!db.objectStoreNames.contains('snapshots')){db.close();return resolve([])}const t=db.transaction('snapshots');const q=t.objectStore('snapshots').getAll();q.onsuccess=()=>resolve(q.result);t.oncomplete=()=>db.close()};r.onerror=()=>resolve([])}))}
async function until(check){for(let i=0;i<80;i++){if(await check())return;await new Promise(r=>setTimeout(r,50))}throw new Error('condition timed out')}
async function visible(page){await page.locator('[data-node-id="image-0"]').waitFor();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor()}
async function measure(page,name,reload=false){calls=[];const started=Date.now();if(reload)await page.reload();else await page.goto(url);await visible(page);metrics.push({name,firstCardMs:Date.now()-started,canvasBytes:calls.filter(c=>c.path===`/api/workflows/${wf.id}`||c.path.endsWith('/canvas')).reduce((n,c)=>n+c.bytes,0)});return calls}
let c,page
try{
 if(process.env.CANVAS_BASELINE_DIST){useBaseline=true;c=await context();page=await c.newPage();catalogDelay=2500;await measure(page,'before-slow-catalogs');await page.waitForTimeout(300);metrics.at(-1).historyRequests=calls.filter(c=>c.path.includes('/history')).length;await c.close();useBaseline=false}
 c=await context();page=await c.newPage();page.setDefaultTimeout(12000)
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 catalogDelay=2500
 await measure(page,'after-cold-slow-catalogs')
 assert(metrics.at(-1).firstCardMs<2200,'首屏不应等待 2.5 秒模型/模板')
 assert.equal(await page.title(),'漫剧造梦场');assert.equal(await page.locator('vite-error-overlay').count(),0)
 assert.equal(calls.filter(c=>c.path.includes('/history')).length,0)
 assert.equal(calls.filter(c=>c.path.endsWith('/raw')).length,0)
 assert(calls.filter(c=>c.path.endsWith('/preview')).length<100)
 await until(async()=> (await cached(page)).length===1)
 checks.push('100 个图片任务、每个 10 版，慢模型/模板不阻塞首屏；不读运行历史或原图')
 catalogDelay=0;await measure(page,'after-warm-refresh',true)
 assert(calls.some(c=>c.path.endsWith('/canvas')&&c.status===304&&c.bytes===0))
 assert.equal(calls.filter(c=>c.path.includes('/history')).length,0)
 checks.push('刷新先鉴权，未变画布收到 304，复用本账号的快照')
 const card=page.locator('[data-node-id="image-0"]')
 await card.hover();await card.getByRole('button',{name:/查看生成结果/}).click()
 const panel=page.getByRole('dialog',{name:'人物 0 · 生成结果',exact:true});await panel.waitFor()
 assert((await panel.innerText()).includes('10 / 10'))
 assert.equal(calls.filter(c=>c.path.includes('/results/')).length,0)
 await panel.getByRole('button',{name:'上一个生成结果',exact:true}).click()
 const adopt=panel.getByRole('checkbox',{name:'采用为当前结果',exact:true});await adopt.click()
 await until(()=>wf.nodes[0].imageCurrentId==='v-0-8')
 assert.equal(wf.nodes[0].image.prompt,wf.nodes[0].imageHistory[8].prompt)
 assert.deepEqual(wf.nodes[0].image.references,[attachment('reference')])
 assert.equal(wf.nodes[0].imageHistory[9].prompt.includes('历史生成提示词'),true)
 assert.equal(calls.filter(c=>c.path.includes('/results/')).length,1)
 await panel.getByRole('button',{name:'收起生成结果',exact:true}).click()
 checks.push('版本数量立即显示；采用旧图片仅取一个快照，原文、换行、参数、参考图及其他历史完整保存')
 await page.screenshot({path:resolve(out,'desktop.png')})
 assert.equal(await page.getByRole('searchbox',{name:'搜索任务',exact:true}).count(),0);await page.keyboard.press('Control+f');const search=page.getByRole('searchbox',{name:'搜索任务',exact:true});await search.fill('搜索关键字');await page.getByRole('button',{name:/人物 1.*搜索关键字/}).first().waitFor();await search.fill('')
 checks.push('首次搜索仍可检索完整提示词')
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'居中显示全部任务',exact:true}).click();await page.screenshot({path:resolve(out,'mobile.png')})
 await page.setViewportSize({width:1440,height:1000})
 wf.nodes[1].title='已更新的任务';await measure(page,'after-changed-refresh',true)
 assert(calls.some(c=>c.path.endsWith('/canvas')&&c.status===200))
 checks.push('服务器标题或版本变化返回 200，替换缓存')
 denied=true;listEmpty=true;await page.reload();await page.getByText('暂无可打开的画布，请新建画布。',{exact:true}).waitFor()
 assert.equal(await page.locator('[data-node-id]').count(),0)
 await until(async()=>!(await cached(page)).length)
 assert(!calls.some(c=>c.method==='POST'))
 checks.push('画布删除/无权访问时不显示缓存，不自动创建画布')
 const cacheCode=ts.transpileModule(readFileSync(resolve(root,'../src/utils/canvasSnapshotCache.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const cacheChecks=await page.evaluate(async code=>{
  const module={exports:{}};new Function('module','exports',code)(module,module.exports);const cache=module.exports
  const detail=id=>({historyIndexed:true,workflow:{id,name:'缓存验证',nodes:[],edges:[]}}),etag='"canvas-v1-'+'a'.repeat(64)+'"'
  const put=async(owner,id)=>cache.storeCanvasSnapshot(owner,id,etag,detail(id),cache.canvasCacheEpoch(owner))
  await put(101,'same');await put(102,'same')
  if(!(await cache.readCanvasSnapshot(101,'same'))||!(await cache.readCanvasSnapshot(102,'same'))||await cache.readCanvasSnapshot(103,'same'))throw Error('账号隔离失败')
  const epoch=cache.canvasCacheEpoch(101);const pending=put(101,'late');await cache.clearCanvasSnapshots(101);await pending
  await cache.storeCanvasSnapshot(101,'late',etag,detail('late'),epoch)
  if(await cache.readCanvasSnapshot(101,'late')||await cache.readCanvasSnapshot(101,'same')||!(await cache.readCanvasSnapshot(102,'same')))throw Error('退出清理/迟到写入失败')
  const huge=detail('huge');huge.workflow.name='x'.repeat(3*1024*1024)
  await cache.storeCanvasSnapshot(102,'huge',etag,huge,cache.canvasCacheEpoch(102))
  if(await cache.readCanvasSnapshot(102,'huge'))throw Error('超大快照写入缓存')
  for(let i=0;i<15;i++)await put(104,'bounded-'+i)
  if(await cache.readCanvasSnapshot(104,'bounded-0')||!(await cache.readCanvasSnapshot(104,'bounded-14')))throw Error('缓存淘汰失败')
  await cache.clearCanvasSnapshots(104);await cache.clearCanvasSnapshots(102)
  return ['账号隔离、退出清理、迟到写入抑制通过','超大快照跳过，缓存数量淘汰通过']
 },cacheCode)
 checks.push(...cacheChecks)
 denied=false;listEmpty=false;await c.close()
 c=await context(true);page=await c.newPage();await measure(page,'indexeddb-disabled')
 checks.push('IndexedDB 被禁用仍可从网络打开画布')
 assert.deepEqual(errors.filter(e=>!e.includes('404')),[])
 writeFileSync(resolve(out,'report.json'),JSON.stringify({url,title:await page.title(),metrics,checks,errors,expectedErrors:'测试权限撤销时注入 HTTP 404',viewports:['1440x1000','390x844'],generationRequests:0},null,2))
 console.log(JSON.stringify({metrics,checks,errors}))
}catch(e){if(page){await page.screenshot({path:resolve(out,'failure.png')});console.log(JSON.stringify({errors,body:(await page.locator('body').innerText()).slice(-2000),calls:calls.filter(c=>c.path.startsWith('/api/')).slice(-12)}))}throw e}
finally{await c?.close();await browser.close();server.close()}

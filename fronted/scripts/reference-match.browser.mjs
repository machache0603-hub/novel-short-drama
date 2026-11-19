// Browser plugin unavailable; existing Playwright validates the built app with fixture APIs only.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

const root=fileURLToPath(new URL('../dist', import.meta.url)), out=process.argv.find(arg=>arg.startsWith('--artifacts='))?.slice(12) || resolve(tmpdir(),'reference-match-browser')
mkdirSync(out,{recursive:true})
const origin=process.argv.find(s=>s.startsWith('--static-origin='))?.slice(16), label=origin?'published':'local'
const id='wf_reference_fixture',owner=99895,checks=[],errors=[],saves=[]
const assets=[{id:'qa-library',name:'文件987.png',path:'图片/文件987.png',dir:'图片',kind:'img',mime:'image/png',size:100,tags:[],updatedAt:'2026-11-10T00:00:00Z'}, {id:'qa-library-2',name:'另一张图.png',path:'图片/另一张图.png',dir:'图片',kind:'img',mime:'image/png',size:100,tags:[],updatedAt:'2026-11-10T00:00:00Z'}]
let headStatus=200, holdHead=false, releaseHead, headCount=0, videoModels=[]
// 参考图 AI 匹配夹具：模拟助手模型目录、报价和匹配结果，只在本地 loopback 内返回，不调用真实模型。
const aiCatalog={available:'100',defaultModel:'route-text:qa',costLimitMicros:0,skills:[],tools:[],models:[{ref:'route-text:qa',name:'QA 识图模型',source:'site',capabilities:{tools:true,vision:true,maxContext:0}},{ref:'route-text:plain',name:'QA 文本模型',source:'site',capabilities:{tools:true,vision:false,maxContext:0}}]}
const aiEstimates=[],aiMatches=[];let holdMatch=false,releaseMatch
const input='【场景设定】\n参考图：营地 石台.png。\n【角色介绍】\n林昭：独立造型参考：林昭-古装.png。\n欧阳风：造型参考：欧阳风.png。\n【分镜脚本】\n林昭-古装.png，场景为：营地 石台.png，欧阳风保持沉默。'
const img=(assetId,name)=>({assetId,name,kind:'img',mime:'image/png',size:100})
const n=(id,title,role,x,y,extra={})=>({id,title,role,x,y,model:'',input:'',instructions:'测试隐藏指令',attachments:[],reads:[],writes:[],...extra})
let workflow={id,name:'参考图模糊匹配验收',updatedAt:'2026-11-10T00:00:00Z',nodes:[
 n('day','场景 营地·石台 日间','image',80,80,{attachments:[img('qa-day','日间场景.png')]}),
 n('night','场景 营地·石台 夜间','image',80,80,{attachments:[img('qa-night','夜间场景.png')]}),
 n('actor','人物 林昭 古装','image',80,80,{attachments:[img('qa-actor','林昭造型.png')]}),
 n('typo','人物 欧阳锋','image',80,80,{attachments:[img('qa-typo','欧阳锋.png')]}),
 n('extra','无关图片','image',80,80,{attachments:[img('qa-extra','无关图片.png')]}),
 n('video','待核对的视频','video',450,120,{input}),
 n('image','待核对的图片','image',450,430,{image:{prompt:'参考：林昭-古装.png。'}})
],edges:[],groups:[]}
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname
  const json=data=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({code:0,data}))}
  if(path.startsWith('/api/assets/qa-library')&&req.method==='HEAD') { headCount++; if(holdHead)await new Promise(resolve=>{releaseHead=resolve});res.statusCode=headStatus;res.setHeader('Content-Type','image/png');res.setHeader('X-Asset-Version','fixture-v1');return res.end() }
  if(path.startsWith('/api/assets/qa-')){res.setHeader('Content-Type','image/svg+xml');return res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="160"><rect width="256" height="160" fill="${path.includes('night')?'#263e69':path.includes('day')?'#b9c6a5':'#bba78d'}"/><path d="M0 160 L80 50 L140 110 L200 60 L256 160" fill="#63796e"/><circle cx="190" cy="40" r="18" fill="#eadfc1"/></svg>`)}
  if(path===`/api/workflows/${id}`&&req.method==='PUT'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk)
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));saves.push(body);workflow={...workflow,...body};return json(null)
  }
  if(path==='/api/agent/reference-match/estimate'||path==='/api/agent/reference-match'){
   assert.equal(req.method,'POST');const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
   if(path.endsWith('/estimate')){aiEstimates.push(body);return json({known:true,maxMicros:300000,personal:false,free:false,images:body.vision?3:0,reserveMicros:5000000,overReserve:false})}
   aiMatches.push(body);if(holdMatch)await new Promise(resolve=>{releaseMatch=resolve})
   const summer=body.candidates.find(item=>item.look==='夏装'),row=body.rows.find(item=>item.name==='张三')
   return json({suggestions:row&&summer?[{row:row.id,candidate:summer.id,reason:'正文写天气很热，夏装更合适'}]:[],costMicros:1200,pending:true,personal:false,imagesSent:body.vision?3:0})
  }
  if(path==='/api/agent/skills')return json(aiCatalog)
  if(path.startsWith('/api/')){
   if(req.method!=='GET'&&!path.endsWith('/media-manifest'))throw Error('Unexpected mutation '+path)
   if(path==='/api/users/me')return json({id:owner,nickname:'隔离验收',role:'user'})
   if(path==='/api/assets'){const q=new URL(req.url,'http://localhost').searchParams.get('q')||'';const items=assets.filter(item=>item.name.includes(q));return json({items,total:items.length,next:''})}
   if(path==='/api/workflows')return json([{id,name:workflow.name,nodeCount:workflow.nodes.length,updatedAt:workflow.updatedAt}])
   if(path===`/api/workflows/${id}`||path===`/api/workflows/${id}/canvas`)return json({workflow,historyIndexed:true})
   if(path.endsWith('/video-batch'))return json(null)
   if(path.endsWith('/video-models'))return json({list:videoModels,protocols:[]})
   if(path.endsWith('/image-models'))return json({list:[]})
   if(path.endsWith('/task-defaults'))return json({revision:0,items:{}})
   if(path==='/api/wallet')return json({available:'100',balance:'100',currency:'CNY'})
   if(path.endsWith('/image-generation'))return json(workflow.nodes.find(node=>path.includes(`/nodes/${node.id}/`))??{})
   return json([])
  }
  const relative=path==='/'?'index.html':path.slice(1),file=resolve(root,relative)
  assert.ok(file.startsWith(resolve(root)+sep)&&existsSync(file),relative)
  res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.ico':'image/x-icon'})[extname(file)]||'application/octet-stream')
  if(origin){const response=await fetch(`${origin}/${relative}`);assert.equal(response.status,200);res.end(Buffer.from(await response.arrayBuffer()))}else res.end(readFileSync(file))
 }catch(e){errors.push(e.message);res.statusCode=500;res.end('Fixture error')}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const base=`http://127.0.0.1:${server.address().port}`
const browser=await chromium.launch({channel:'chrome',headless:true})
const context=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:1000}})
await context.addInitScript(({id,owner})=>{
 if(location.protocol==='about:')return
 localStorage.setItem('mojian-theme','dark');localStorage.setItem('mojian-flow-last-wf:user:'+owner,id)
 Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Fixture cold read','SecurityError')}})
},{id,owner})
const page=await context.newPage();page.setDefaultTimeout(12000)
page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(['error','warning'].includes(m.type())&&m.text()!=='Service Worker registration blocked by Playwright')errors.push(m.type()+': '+m.text())})
const dialog=page.getByRole('dialog',{name:'核对参考图',exact:true})
const confirm=()=>dialog.getByRole('button',{name:'确认匹配并替换',exact:true})
const list=()=>dialog.getByRole('navigation',{name:'参考条目',exact:true})
const items=()=>list().getByRole('button',{name:/：/})
const quote=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
const item=name=>list().getByRole('button',{name:new RegExp('^'+quote(name)+'：')})
const group=name=>list().getByRole('region',{name,exact:true})
const detail=name=>dialog.getByRole('region',{name:'核对 '+name,exact:true})
const pick=pattern=>dialog.getByRole('button',{name:pattern})
// 新对应行：`参考图：名称={{引用}}；…`，其后空一行接正文。
function mappedBody(prompt){
 const line=prompt.split('\n',1)[0]
 assert.match(line,/^参考图：[^=\n；]+=\{\{[^{}]+\}\}(；[^=\n；]+=\{\{[^{}]+\}\})*$/)
 const rest=prompt.slice(line.length);if(!rest)return ''
 assert.ok(rest.startsWith('\n\n'));return rest.slice(2)
}
async function until(fn){for(let i=0;i<200;i++){if(await fn())return;await pause(50)}assert.fail('Timed out waiting for fixture')}
async function shot(name){await page.screenshot({path:resolve(out,label+'-'+name+'.png'),animations:'disabled'})}
async function open(nodeId){
 await page.getByRole('button',{name:'居中显示全部任务',exact:true}).click()
 const card=page.locator(`[data-node-id="${nodeId}"]`);await card.waitFor();const box=await card.boundingBox();await page.mouse.click(box.x+box.width*.5,box.y+box.height*.55)
 const panel=page.getByRole('region',{name:nodeId==='video'?'视频任务编辑器':'图片任务编辑器',exact:true});await panel.waitFor();return panel
}
async function save(){await page.keyboard.press('Control+s');await pause(400)}
async function fits(){
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 assert.ok(await confirm().isVisible());assert.ok(await dialog.evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().bottom<=innerHeight))
 const nav=await list().boundingBox(),panel=await dialog.getByRole('region',{name:/^核对 /}).boundingBox(),box=await dialog.boundingBox()
 assert.ok(nav&&panel&&nav.height>40&&panel.height>80);assert.ok(panel.x+panel.width<=box.x+box.width+1&&nav.x>=box.x-1)
}
const content=nodeId=>{const node=workflow.nodes.find(n=>n.id===nodeId);return nodeId==='image'?node.image.prompt:node.videoInputOverride??node.input}
const subject=nodeId=>workflow.nodes.find(n=>n.id===nodeId)?.imageSubject
try{
 await page.goto(base+'/#/storyboard-flow');await page.getByRole('navigation',{name:'画布创建工具'}).waitFor()
 assert.equal(page.url(),base+'/#/storyboard-flow')
 assert.equal(await page.title(),'漫剧造梦场');assert.equal(await page.locator('vite-error-overlay').count(),0)
 let panel=await open('video');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await items().count(),3);assert.equal(await group('场景').getByRole('button',{name:/：/}).count(),1);assert.equal(await group('人物').getByRole('button',{name:/：/}).count(),2)
 assert.match(await dialog.innerText(),/0\/\d+ 已就绪 · 3 项待处理/);assert.match(await dialog.innerText(),/还有 3 项待指定/)
 assert.equal(await dialog.getByRole('combobox').count(),0)
 await shot('pending-dark')
 await item('营地 石台').click();await pick(/^选择 .*营地·石台 夜间/).click()
 await detail('林昭-古装').waitFor();await pick(/^选择 .*人物 林昭 古装/).click()
 await detail('欧阳风').waitFor();await pick(/^选择 .*人物 欧阳锋/).click()
 assert.equal(await confirm().isDisabled(),false);assert.doesNotMatch(await dialog.innerText(),/待指定/)
 await dialog.getByText('查看替换后的正文（5 处）',{exact:true}).click()
 assert.match(await dialog.locator('pre').innerText(),/@场景 营地·石台 夜间/)
 await dialog.getByRole('button',{name:'取消',exact:true}).click();await save()
 assert.equal(workflow.edges.length,0);assert.equal(content('video'),input)
 checks.push('opening, choosing candidates (auto-advancing to the next pending item) and previewing never mutate references; Cancel leaves the graph intact')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 await item('营地 石台').click();await pick(/^选择 .*营地·石台 日间/).click();await pick(/^选择 .*人物 林昭 古装/).click()
 const search=dialog.getByRole('searchbox',{name:'搜索参考图'})
 await search.fill('林昭');assert.match(await dialog.innerText(),/含搜索隐藏的 2 项/);assert.match(await dialog.innerText(),/还有 1 项待指定（含搜索隐藏项）/)
 await dialog.getByRole('button',{name:'清空搜索',exact:true}).click()
 await item('欧阳风').click();await pick(/^选择 .*人物 欧阳锋/).click();assert.equal(await confirm().isDisabled(),false)
 await item('林昭-古装').click();await dialog.getByRole('textbox',{name:'对应名称 2',exact:true}).fill('林昭=造型')
 await confirm().click();await dialog.getByRole('alert').waitFor()
 assert.match(await dialog.getByRole('alert').innerText(),/等号/)
 assert.equal(workflow.edges.length,0);assert.equal(content('video'),input)
 await dialog.getByRole('textbox',{name:'对应名称 2',exact:true}).fill('林昭，造型')
 await dialog.getByText('查看替换后的正文（5 处）',{exact:true}).click()
 const linePreview=await dialog.locator('pre').innerText()
 assert.equal(linePreview.split('\n')[0],'参考图：营地 石台=@场景 营地·石台 日间；林昭，造型=@人物 林昭 古装；欧阳风=@人物 欧阳锋')
 assert.ok(!linePreview.includes('【参考图对应】')&&!linePreview.includes('只参考'))
 await shot('selected-dark')
 checks.push('a single one-line mapping replaces the grouped block; equals-sign names are rejected atomically and comma names allowed; hidden search results are counted')
 await page.setViewportSize({width:390,height:844});await shot('selected-mobile')
 // 视频工具栏无论是否为顶层 popover，都不能盖住核对弹窗的搜索、列表与确认按钮。
 for(const target of [dialog.getByRole('searchbox',{name:'搜索参考图'}),items().first(),confirm()])assert.ok(await target.evaluate(el=>{const r=el.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!top&&(el===top||el.contains(top))}))
 await fits()
 await item('营地 石台').click();await detail('营地 石台').waitFor();await fits();await shot('list-mobile-dark')
 await page.setViewportSize({width:1440,height:1000})
 await confirm().click();await until(async()=>await dialog.count()===0);await page.keyboard.press('Escape');await save()
 await until(()=>workflow.edges.length===3);const matched=content('video')
 const body=input.replaceAll('营地 石台.png','{{图片:day:场景 营地·石台 日间}}').replaceAll('林昭-古装.png','{{图片:actor:人物 林昭 古装}}').replaceAll('欧阳风.png','{{图片:typo:人物 欧阳锋}}')
 assert.equal(mappedBody(matched),body)
 assert.equal(matched.split('\n')[0],'参考图：营地 石台={{图片:day:场景 营地·石台 日间}}；林昭，造型={{图片:actor:人物 林昭 古装}}；欧阳风={{图片:typo:人物 欧阳锋}}')
 await page.keyboard.press('Control+z');await save();await until(()=>workflow.edges.length===0);assert.equal(content('video'),input)
 await page.keyboard.press('Control+Shift+z');await save();await until(()=>workflow.edges.length===3);assert.equal(content('video'),matched)
 checks.push('confirmation applies exactly five filename replacements, three connections and one mapping line; one undo/redo restores both; 390px layout keeps list and detail inside the viewport')
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor();panel=await open('video')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await confirm().isDisabled(),false);assert.doesNotMatch(await dialog.innerText(),/待指定/)
 await item('林昭，造型').click();assert.equal(await dialog.getByRole('textbox',{name:'对应名称 2',exact:true}).inputValue(),'林昭，造型')
 await dialog.getByText('查看替换后的正文（0 处）',{exact:true}).click()
 assert.ok((await dialog.locator('pre').innerText()).startsWith('参考图：营地 石台=@场景 营地·石台 日间；林昭，造型='))
 checks.push('kind groups follow scene/person introductions; comma name survives refresh, repeated confirmation and the zero-replacement preview')
 await confirm().click();await page.keyboard.press('Escape');await save();assert.equal(content('video'),matched)
 checks.push('saved native references survive refresh and repeated matching without changes')
 await page.keyboard.press('Control+k');await page.getByRole('option',{name:'切换到浅色模式',exact:true}).click()
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.match(await dialog.innerText(),/还有 1 项待指定/)
 await pick(/^选择 .*人物 林昭 古装/).click()
 await shot('image-light');await confirm().click();await page.keyboard.press('Escape');await save()
 await until(()=>content('image').includes('{{图片:actor:'));assert.match(content('image'),/参考：\{\{图片:actor:人物 林昭 古装\}\}。$/)
 checks.push('image editor uses the same review flow; desktop light/dark and narrow layouts stay within the viewport')
 // 本轮用户示例：精确姓名、部分名称候选、仅声音角色及连写文件名。
 const inlineInput='【角色介绍】\n林壮（A级）：0秒；伏在巨兽头部眼侧，左手扣鳞缝，右手倒握骨尖长矛发动致命刺击。\n四足大地吼（G级）：0秒；成年四足鳞甲巨兽，眼部成为攻击目标；遭受眼部重创。\n旁白（仅声音）：0.8秒；解释探索队矛尖已由石制换成骨制及其优缺点。\n【分镜脚本】\n林壮握住长矛，四足大地吼抬头。'
 const touchingInput='视角依据：林间空地全景四视图.png左下侧视图的枝干、近侧岩石；机位：树间枝桠外侧略高于人肩。'
 workflow={...workflow,nodes:[
  n('actor','人物 林壮','image',80,80,{attachments:[img('qa-actor','林壮.png')]}),
  n('beast','大地吼','image',80,80,{attachments:[img('qa-beast','大地吼.png')]}),
  n('voice','旁白','image',80,80,{attachments:[img('qa-voice','旁白.png')]}),
  n('scene','场景 林间空地全景四视图','image',80,80,{attachments:[img('qa-scene','林间空地全景四视图.png')]}),
  n('video','角色介绍匹配','video',450,120,{input:inlineInput}),
  n('image','连写文件名匹配','image',450,430,{image:{prompt:touchingInput}})
 ],edges:[],groups:[]}
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor()
 await page.keyboard.press('Control+k');await page.getByRole('option',{name:'切换到浅色模式',exact:true}).click()
 panel=await open('video');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await items().count(),2);await item('林壮').waitFor();assert.match(await item('林壮').getAttribute('aria-label'),/已匹配/)
 assert.match(await item('四足大地吼').getAttribute('aria-label'),/待选/);await detail('四足大地吼').waitFor()
 await shot('inline-pending-light')
 await pick(/^选择 .*大地吼/).click()
 await dialog.getByText('查看替换后的正文（2 处）',{exact:true}).click()
 assert.equal(await dialog.locator('pre mark').count(),2)
 assert.match(await dialog.locator('pre').innerText(),/林壮@人物 林壮（A级）/)
 assert.match(await dialog.locator('pre').innerText(),/四足大地吼@大地吼（G级）/)
 assert.match(await dialog.locator('pre').innerText(),/旁白（仅声音）/)
 assert.equal(content('video'),inlineInput);assert.equal(workflow.edges.length,0)
 await shot('inline-selected-light')
 await page.setViewportSize({width:390,height:844});await shot('inline-selected-mobile');await fits()
 await page.setViewportSize({width:1440,height:1000})
 await confirm().click();await until(async()=>await dialog.count()===0)
 const editor=panel.locator('[contenteditable="true"]').first()
 await until(async()=>await editor.locator('.att-ref[data-token]').count()===4)
 const nativeTokens=await editor.locator('.att-ref[data-token]').evaluateAll(els=>els.map(el=>({token:el.dataset.token,editable:el.getAttribute('contenteditable'),before:el.previousSibling?.textContent,after:el.nextSibling?.textContent})))
 assert.ok(nativeTokens.every(token=>token.editable==='false'))
 assert.ok(nativeTokens.some(token=>token.token==='{{图片:actor:人物 林壮}}'&&token.before?.endsWith('林壮')&&token.after?.startsWith('（A级）')))
 assert.ok(nativeTokens.some(token=>token.token==='{{图片:beast:大地吼}}'&&token.before?.endsWith('四足大地吼')&&token.after?.startsWith('（G级）')))
 assert.ok(nativeTokens.every(token=>!token.token.includes('voice')))
 await shot('inline-native-chips')
 await editor.screenshot({path:resolve(out,label+'-native-editor.png'),animations:'disabled'})
 await page.keyboard.press('Escape');await save();await until(()=>workflow.edges.length===2)
 const inlineMatched=content('video'), expectedInline=inlineInput.replace('林壮（','林壮{{图片:actor:人物 林壮}}（').replace('四足大地吼（','四足大地吼{{图片:beast:大地吼}}（')
 assert.equal(mappedBody(inlineMatched),expectedInline)
 await page.keyboard.press('Control+z');await save();await until(()=>workflow.edges.length===0);assert.equal(content('video'),inlineInput)
 await page.keyboard.press('Control+Shift+z');await save();await until(()=>workflow.edges.length===2);assert.equal(content('video'),inlineMatched)
 checks.push('bare names preserve original names and ratings with native non-editable chips; fuzzy beast needs selection, narrator and narration stay intact; one undo/redo restores text and edges')
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor();panel=await open('video')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await confirm().isDisabled(),false);assert.doesNotMatch(await dialog.innerText(),/待指定/)
 assert.equal(await dialog.locator('details').count(),2)
 await dialog.getByText('查看替换后的正文（0 处）',{exact:true}).click()
 assert.ok((await dialog.locator('pre').innerText()).startsWith('参考图：林壮=@人物 林壮；四足大地吼=@大地吼'))
 await confirm().click();await page.keyboard.press('Escape');await save();assert.equal(content('video'),inlineMatched)
 checks.push('bare-name associations survive save/reload and repeated matching adds no duplicate chips')
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await confirm().isDisabled(),false)
 await dialog.getByText('查看替换后的正文（1 处）',{exact:true}).click()
 assert.match(await dialog.locator('pre').innerText(),/视角依据：@场景 林间空地全景四视图左下侧视图的枝干/)
 assert.equal(await dialog.locator('pre mark').count(),1);await shot('touching-filename-light')
 await confirm().click();await until(async()=>await dialog.count()===0)
 assert.equal(await panel.locator('[contenteditable="true"]').first().locator('.att-ref').count(),2)
 await page.keyboard.press('Escape');await save()
 await until(()=>content('image').includes('{{图片:scene:'))
 assert.equal(mappedBody(content('image')),touchingInput.replace('林间空地全景四视图.png','{{图片:scene:场景 林间空地全景四视图}}'))
 checks.push('Chinese immediately following a filename stays intact in the preview, native chip and saved image prompt')
 // 未识别主体与资产库人工选图：全部接口均为本地隔离数据。
 const groupInput='【角色介绍】\n林壮（A级）：0秒；探索队共同带队者；独立造型参考：林壮.png。\n四足大地吼（G级）：0秒；成年鳞甲巨兽；独立造型参考：四足大地吼.png。\n林强（A级）：8.8秒；仍在树上；独立造型参考：林强.png。\n探索队族人（B级群像）：12.6秒；幸存队员仍分散在树上，保持既定原始衣饰、装备与避险姿态；造型依据：既定探索队群像。'
 const groupOnly='【角色介绍】\n探索队族人（B级群像）：12.6秒；幸存队员仍分散在树上；造型依据：既定探索队群像。'
 workflow={...workflow,nodes:[...['林壮','四足大地吼','林强'].map((name,i)=>n('p'+i,name,'image',80,80,{attachments:[img('qa-p'+i,name+'.png')]})),
  ...Array.from({length:44},(_,i)=>n('extra'+i,'图片'+(100+i)+'.png','image',80,80,{attachments:[img('qa-extra'+i,'图片'+(100+i)+'.png')]})),
  n('video','群像人工匹配','video',450,120,{input:groupInput}),n('image','资产库人工匹配','image',450,430,{image:{prompt:groupOnly}})],edges:[],groups:[]}
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor();panel=await open('video')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await group('人物').getByRole('button',{name:/：/}).count(),4);await detail('探索队族人').waitFor()
 assert.match(await dialog.innerText(),/还有 1 项待指定/);assert.match(await dialog.innerText(),/群像或文字依据需要人工指定图片/)
 await dialog.getByRole('searchbox',{name:'搜索参考图'}).fill('林壮');assert.match(await dialog.innerText(),/还有 1 项待指定（含搜索隐藏项）/)
 await dialog.getByRole('button',{name:'清空搜索',exact:true}).click();await shot('manual-pending')
 await dialog.getByRole('button',{name:'为 探索队族人 选择图片',exact:true}).click()
 assert.equal(await dialog.getByRole('button',{name:/^选用 /}).count(),40)
 await dialog.getByRole('button',{name:'显示更多图片'}).click();assert.equal(await dialog.getByRole('button',{name:/^选用 /}).count(),47)
 await dialog.getByRole('searchbox',{name:'搜索可选图片'}).fill('图片143')
 assert.equal(await dialog.getByRole('button',{name:/^选用 /}).count(),1)
 await dialog.getByRole('button',{name:/^选用 .*图片143/}).click()
 assert.equal(await confirm().isDisabled(),false);await dialog.getByText('查看替换后的正文（4 处）',{exact:true}).click()
 assert.match(await dialog.locator('pre').innerText(),/探索队族人@图片143.png（B级群像）/)
 assert.match(await dialog.locator('pre').innerText(),/造型依据：既定探索队群像/)
 await dialog.getByRole('button',{name:'取消',exact:true}).click();await save()
 assert.equal(workflow.edges.length,0);assert.equal(content('video'),groupInput)
 checks.push('all four subjects are listed with the unresolved group selected first; manual canvas selection searches all 47 images and paginates, cancel changes nothing')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.getByRole('button',{name:'为 探索队族人 选择图片',exact:true}).click()
 await dialog.getByRole('searchbox',{name:'搜索可选图片'}).fill('图片143');await dialog.getByRole('button',{name:/^选用 .*图片143/}).click()
 await confirm().click();await until(async()=>await dialog.count()===0)
 const groupEditor=panel.locator('[contenteditable="true"]').first()
 assert.ok(await groupEditor.locator('.att-ref[data-token="{{图片:extra43:图片143.png}}"]',{}).count()>=1)
 await page.keyboard.press('Escape');await save();await until(()=>workflow.edges.length===4)
 const groupMatched=content('video');assert.match(groupMatched,/探索队族人\{\{图片:extra43:图片143.png\}\}（B级群像）/)
 await page.keyboard.press('Control+z');await save();await until(()=>workflow.edges.length===0);assert.equal(content('video'),groupInput)
 await page.keyboard.press('Control+Shift+z');await save();await until(()=>workflow.edges.length===4)
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor();panel=await open('video')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();assert.equal(await confirm().isDisabled(),false)
 await dialog.getByText('查看替换后的正文（0 处）',{exact:true}).waitFor()
 await confirm().click();await page.keyboard.press('Escape');await save();assert.equal(content('video'),groupMatched)
 checks.push('manual canvas choice inserts a native stable chip after original group name, preserves timing/basis, supports one undo/redo and save/reload/repeat')
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click()
 await confirm().click();const skipConfirm=dialog.getByRole('button',{name:'跳过 1 项并确认',exact:true})
 await skipConfirm.waitFor();assert.match(await dialog.getByRole('status').innerText(),/再次点击将跳过 1 项未指定的条目/)
 assert.equal(await dialog.count(),1);await shot('skip-armed-light')
 await skipConfirm.click();await until(async()=>await dialog.count()===0);await page.keyboard.press('Escape');await save()
 assert.equal(content('image'),groupOnly);assert.equal(workflow.edges.length,4)
 checks.push('pending items no longer block confirmation: the first click arms skipping, the second confirms and an all-skipped result is a no-op')
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click()
 await dialog.getByRole('button',{name:'本条不引用图片 探索队族人',exact:true}).click()
 assert.doesNotMatch(await dialog.innerText(),/待指定/);await confirm().click();await page.keyboard.press('Escape');await save()
 assert.equal(content('image'),groupOnly);assert.equal(workflow.edges.length,4)
 checks.push('explicit skip resolves an unmatched subject and all-skipped confirmation is a no-op')
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click()
 await dialog.getByRole('button',{name:'为 探索队族人 选择图片',exact:true}).click();await dialog.getByRole('button',{name:'从资产库选择',exact:true}).click()
 const assetDialog=page.getByRole('dialog',{name:'从资产库选择参考图',exact:true})
 await assetDialog.waitFor();assert.equal(await dialog.count(),0)
 await page.keyboard.press('Escape');await dialog.waitFor();assert.ok(await dialog.getByRole('searchbox',{name:'搜索可选图片'}).isVisible())
 await page.keyboard.press('Escape');await detail('探索队族人').waitFor();assert.match(await dialog.innerText(),/还有 1 项待指定/)
 await dialog.getByRole('button',{name:'为 探索队族人 选择图片',exact:true}).click();await dialog.getByRole('button',{name:'从资产库选择',exact:true}).click();await assetDialog.waitFor()
 await assetDialog.getByRole('textbox',{name:'搜索素材名称'}).fill('文件987')
 await assetDialog.getByText('文件987.png',{exact:true}).click()
 await assetDialog.getByRole('button',{name:'选用并返回核对'}).click();await dialog.waitFor()
 assert.match(await dialog.innerText(),/待添加/);assert.equal(await confirm().isDisabled(),false)
 assert.equal(content('image'),groupOnly);assert.equal(workflow.nodes.find(node=>node.id==='image').image.references?.length??0,0)
 await dialog.getByText('查看替换后的正文（1 处）',{exact:true}).click();await shot('library-staged')
 await page.setViewportSize({width:390,height:844});await shot('library-mobile');await fits()
 await page.setViewportSize({width:1440,height:1000})
 await dialog.getByRole('button',{name:'取消',exact:true}).click();await save();assert.equal(content('image'),groupOnly)
 checks.push('asset picker is reachable above the review dialog, searches and returns a staged single image; Esc returns one level, cancel leaves prompt/attachments untouched; mobile layout fits')
 async function stageLibrary(){
  await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.getByRole('button',{name:'为 探索队族人 选择图片',exact:true}).click();await dialog.getByRole('button',{name:'从资产库选择',exact:true}).click();await assetDialog.waitFor()
  await assetDialog.getByRole('textbox',{name:'搜索素材名称'}).fill('')
  await assetDialog.getByText('文件987.png',{exact:true}).click();await assetDialog.getByText('另一张图.png',{exact:true}).click()
  assert.match(await assetDialog.innerText(),/已选 1 项/)
  await assetDialog.getByText('文件987.png',{exact:true}).dblclick();await dialog.waitFor();assert.equal(await confirm().isDisabled(),false)
 }
 await stageLibrary();holdHead=true;const beforeHead=headCount;await confirm().click();await until(()=>headCount>beforeHead)
 await dialog.getByRole('button',{name:'取消',exact:true}).click();releaseHead();holdHead=false;await save();assert.equal(content('image'),groupOnly)
 assert.equal(workflow.nodes.find(node=>node.id==='image').image.references?.length??0,0)
 checks.push('asset selection is single-choice; cancelling an in-flight permission check cannot add a late attachment or alter the graph')
 await stageLibrary();headStatus=404;await confirm().click();await dialog.getByRole('alert').waitFor();assert.match(await dialog.getByRole('alert').innerText(),/404/)
 assert.equal(content('image'),groupOnly);assert.equal(workflow.nodes.find(node=>node.id==='image').image.references?.length??0,0)
 // 浏览器会对预期的 404 打一条网络错误，不是页面异常。
 assert.equal(errors.filter(error=>error.includes('404')).length,1);errors.splice(errors.findIndex(error=>error.includes('404')),1)
 headStatus=200;await confirm().click();await until(async()=>await dialog.count()===0)
 assert.equal(await panel.locator('.att-ref[data-token="{{参考图:qa-library}}"]',{}).count(),2)
 await page.keyboard.press('Escape');await save();await until(()=>content('image').includes('{{参考图:qa-library}}'))
 const libraryMatched=content('image');assert.equal(workflow.nodes.find(node=>node.id==='image').image.references.length,1)
 await page.keyboard.press('Control+z');await save();await until(()=>content('image')===groupOnly);assert.equal(workflow.nodes.find(node=>node.id==='image').image.references?.length??0,0)
 await page.keyboard.press('Control+Shift+z');await save();await until(()=>content('image')===libraryMatched)
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor();panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click()
 assert.equal(await confirm().isDisabled(),false);await dialog.getByText('查看替换后的正文（0 处）',{exact:true}).waitFor()
 await confirm().click();await page.keyboard.press('Escape');await save();assert.equal(content('image'),libraryMatched);assert.equal(workflow.nodes.find(node=>node.id==='image').image.references.length,1)
 checks.push('failed asset permission check keeps all changes staged; retry applies attachment+chip atomically, one undo removes both, reload and repeated matching are idempotent')
 // 有上限型号：仅在隔离夹具内核对，确认按钮禁用且没有任何提交/附件变化。
 const longInput='林昭'+'文'.repeat(3990), modelRef='canvas-protocol:fixture:seedance-2.0-fast'
 videoModels=[{ref:modelRef,name:'Seedance 2.0 Fast',model:'seedance-2.0-fast',protocol:'doubao-canvas-workspace',source:'personal',runtime:'electron',ready:true,referenceReady:true,defaultMode:'omni',modes:[{id:'omni',name:'全能参考',workflow:'seedance-2.0-fast',promptMax:4000,imageMin:0,imageMax:10,durationMax:15,resolutions:[],seed:false}]}]
 workflow={...workflow,nodes:[n('actor','人物 林昭','image',80,80,{attachments:[img('qa-actor','林昭.png')]}),n('video','长度校验','video',450,120,{input:longInput,model:modelRef,video:{mode:'omni'}})],edges:[],groups:[]}
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor();panel=await open('video')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.match(await dialog.getByRole('alert').innerText(),/加入对应说明后超出长度上限.*4000/)
 assert.ok(await confirm().isDisabled());assert.equal(content('video'),longInput);assert.equal(workflow.edges.length,0)
 await dialog.getByText('查看替换后的正文（0 处）',{exact:true}).click();await shot('length-limit-light')
 await dialog.getByRole('button',{name:'取消',exact:true}).click();await save()
 assert.equal(content('video'),longInput)
 checks.push('DB3/DB4 prompt length is checked before confirmation, shows the actual 4000 limit, disables confirmation, never truncates text or changes references')
 // 同一主体多形象（2026-11-19）：形象切换、默认形象、弹窗内标注与右键设置。
 videoModels=[]
 const lookInput='【角色介绍】\n张三（冬装）：0秒；站在雪地里。'
 workflow={...workflow,nodes:[
  n('winter','图1','image',40,60,{attachments:[img('qa-winter','冬装.png')],imageSubject:{name:'张三',look:'冬装'}}),
  n('summer','图2','image',40,300,{attachments:[img('qa-summer','夏装.png')],imageSubject:{name:'张三',look:'夏装',default:true}}),
  n('spring','张三-春装','image',40,540,{attachments:[img('qa-spring','春装.png')]}),
  n('video','形象匹配','video',480,120,{input:lookInput}),
  n('image','默认形象','image',480,460,{image:{prompt:'张三走进院子。'}})],edges:[],groups:[]}
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor()
 await page.getByRole('button',{name:'居中显示全部任务',exact:true}).click()
 assert.ok((await page.locator('[data-node-id="summer"]').innerText()).includes('张三 · 夏装 ★'));assert.ok((await page.locator('[data-node-id="winter"]').innerText()).includes('张三 · 冬装'))
 assert.ok(!(await page.locator('[data-node-id="spring"]').innerText()).includes('张三 · 春装'))
 await shot('subject-badges-light')
 panel=await open('video');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.match(await item('张三（冬装）').getAttribute('aria-label'),/形象：冬装/)
 const looks=dialog.getByRole('group',{name:'选择形象',exact:true})
 assert.deepEqual(await looks.getByRole('button').evaluateAll(els=>els.map(el=>[el.querySelector('strong').textContent,el.getAttribute('aria-pressed')])),[['夏装','false'],['冬装','true'],['春装','false']])
 assert.match(await detail('张三').innerText(),/正文写明形象：冬装/)
 await shot('looks-light')
 await looks.getByRole('button',{name:/图2/}).click();await item('张三（夏装）').waitFor()
 await dialog.getByText('查看替换后的正文（1 处）',{exact:true}).click()
 assert.equal((await dialog.locator('pre').innerText()).split('\n')[0],'参考图：张三（夏装）=@图2')
 await looks.getByRole('button',{name:/图1/}).click();await confirm().click();await until(async()=>await dialog.count()===0)
 await page.keyboard.press('Escape');await save();await until(()=>workflow.edges.length===1)
 assert.deepEqual(workflow.edges.map(edge=>edge.from),['winter'])
 assert.equal(content('video'),'参考图：张三（冬装）={{图片:winter:图1}}\n\n【角色介绍】\n张三{{图片:winter:图1}}（冬装）：0秒；站在雪地里。')
 checks.push('three looks of one subject collapse into one item; the look written in the introduction is preselected, switching looks updates the mapping line, and only the chosen look is connected')
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 await item('张三（夏装）').waitFor();assert.match(await detail('张三').innerText(),/默认形象「夏装」/)
 await dialog.getByRole('button',{name:'标注主体/形象',exact:true}).click()
 assert.equal(await dialog.getByRole('combobox',{name:'图片主体',exact:true}).inputValue(),'张三')
 await dialog.getByRole('textbox',{name:'图片形象',exact:true}).fill('夏季');await dialog.getByRole('button',{name:'应用',exact:true}).click()
 await item('张三（夏季）').waitFor();assert.match(await dialog.innerText(),/同时保存 1 张图片的主体\/形象/)
 assert.match(await detail('张三').innerText(),/张三（夏季）=@图2/);await shot('subject-inline-light')
 assert.equal(subject('summer').look,'夏装')
 await confirm().click();await until(async()=>await dialog.count()===0);await page.keyboard.press('Escape');await save()
 await until(()=>content('image').startsWith('参考图：张三（夏季）={{图片:summer:图2}}'))
 assert.deepEqual(subject('summer'),{name:'张三',look:'夏季',default:true});assert.equal(content('image'),'参考图：张三（夏季）={{图片:summer:图2}}\n\n张三走进院子。')
 assert.ok((await page.locator('[data-node-id="summer"]').innerText()).includes('张三 · 夏季 ★'))
 await page.keyboard.press('Control+z');await save();await until(()=>content('image')==='张三走进院子。');assert.equal(subject('summer').look,'夏装')
 await page.keyboard.press('Control+Shift+z');await save();await until(()=>subject('summer').look==='夏季')
 checks.push('without a written look the manual default is preselected; inline subject/look edits update the mapping name and save with the match as one undo step')
 await page.getByRole('button',{name:'居中显示全部任务',exact:true}).click()
 const springBox=await page.locator('[data-node-id="spring"]').boundingBox();await page.mouse.click(springBox.x+springBox.width/2,springBox.y+springBox.height/2,{button:'right'})
 await page.getByRole('menuitem',{name:/^设置主体与形象/}).click()
 const subjectDialog=page.getByRole('dialog',{name:'设置主体与形象',exact:true});await subjectDialog.waitFor()
 assert.equal(await subjectDialog.getByRole('combobox',{name:'主体名称',exact:true}).inputValue(),'张三')
 assert.equal(await subjectDialog.getByRole('combobox',{name:'形象 张三-春装',exact:true}).inputValue(),'春装')
 await subjectDialog.getByRole('combobox',{name:'主体名称',exact:true}).fill('张三；李四');await subjectDialog.getByRole('button',{name:'保存',exact:true}).click()
 assert.match(await subjectDialog.getByRole('alert').innerText(),/分号/);assert.equal(subject('spring'),undefined)
 await subjectDialog.getByRole('combobox',{name:'主体名称',exact:true}).fill('张三')
 await subjectDialog.getByRole('textbox',{name:'关键词 张三-春装',exact:true}).fill('春天，桃花')
 await subjectDialog.getByRole('checkbox',{name:'设为默认形象 张三-春装',exact:true}).check();await shot('subject-dialog-light')
 await subjectDialog.getByRole('button',{name:'保存',exact:true}).click();await until(async()=>await subjectDialog.count()===0);await save()
 await until(()=>subject('spring')?.default===true)
 assert.deepEqual(subject('spring'),{name:'张三',look:'春装',keywords:['春天','桃花'],default:true});assert.equal(subject('summer').default,undefined)
 assert.ok((await page.locator('[data-node-id="spring"]').innerText()).includes('张三 · 春装 ★'))
 checks.push('right-click “设置主体与形象” prefills from the title, rejects semicolons, saves keywords and keeps a single default per subject; canvas badges follow')
 // 参考图 AI 匹配（二期）：模型目录、报价、识图开关、建议预选与确认；关闭窗口后迟到的结果作废。
 const aiInput='【角色介绍】\n张三：站在院子里，天气很热。'
 workflow={...workflow,nodes:[
  n('winter','图1','image',40,60,{attachments:[img('qa-winter','冬装.png')],imageSubject:{name:'张三',look:'冬装'}}),
  n('summer','图2','image',40,300,{attachments:[img('qa-summer','夏装.png')],imageSubject:{name:'张三',look:'夏装'}}),
  n('spring','张三-春装','image',40,540,{attachments:[img('qa-spring','春装.png')]}),
  n('video','AI 匹配','video',480,120,{input:aiInput})],edges:[],groups:[]}
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor()
 panel=await open('video');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.match(await item('张三').getAttribute('aria-label'),/待选形象/)
 await dialog.getByRole('button',{name:'AI 智能匹配',exact:true}).click()
 const aiPanel=dialog.getByRole('region',{name:'AI 智能匹配',exact:true});await aiPanel.waitFor()
 const aiModel=aiPanel.getByRole('combobox',{name:'AI 匹配模型',exact:true}),aiVision=aiPanel.getByRole('checkbox',{name:'同时识别图片'})
 await until(async()=>(await aiModel.inputValue())==='route-text:qa');await aiPanel.getByText('预计最多 ¥0.30',{exact:true}).waitFor()
 const firstEstimate=aiEstimates.at(-1)
 assert.equal(firstEstimate.vision,false);assert.equal(firstEstimate.canvasId,id);assert.deepEqual(firstEstimate.rows.map(row=>[row.name,row.kind,row.text]),[['张三','person','张三：站在院子里，天气很热。']])
 assert.deepEqual(firstEstimate.candidates.slice(0,3).map(item=>[item.title,item.subject,item.look]),[['图1','张三','冬装'],['图2','张三','夏装'],['张三-春装','张三','春装']])
 await aiVision.check();await until(()=>aiEstimates.at(-1).vision===true)
 await aiModel.selectOption('route-text:plain');assert.equal(await aiVision.isChecked(),false);assert.ok(await aiVision.isDisabled())
 await aiModel.selectOption('route-text:qa');await aiVision.check();await until(()=>aiEstimates.at(-1).vision===true&&aiEstimates.at(-1).model==='route-text:qa')
 assert.equal(aiMatches.length,0);assert.equal(content('video'),aiInput);await shot('ai-panel-dark')
 checks.push('AI panel reuses the assistant catalog, estimates before running, remembers vision only for vision models and sends no request until started')
 const startAi=aiPanel.getByRole('button',{name:'开始匹配（1 项）',exact:true})
 holdMatch=true;await startAi.click();await until(()=>aiMatches.length===1)
 assert.ok(await aiPanel.getByRole('button',{name:'AI 匹配中…',exact:true}).isDisabled())
 await dialog.getByRole('button',{name:'取消',exact:true}).click();releaseMatch();holdMatch=false;await pause(300)
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.match(await item('张三').getAttribute('aria-label'),/待选形象/);assert.equal(await dialog.getByRole('region',{name:'AI 智能匹配',exact:true}).count(),0)
 checks.push('closing the review dialog during AI matching discards the late result; reopening starts clean')
 await dialog.getByRole('button',{name:'AI 智能匹配',exact:true}).click();await aiPanel.getByText('预计最多 ¥0.30',{exact:true}).waitFor()
 await startAi.click();await item('张三（夏装）').waitFor()
 assert.equal(aiMatches.at(-1).vision,true);assert.match(await item('张三（夏装）').getAttribute('aria-label'),/AI 建议 · 夏装/)
 assert.match(await aiPanel.innerText(),/AI 已预选 1 项（识别了 3 张图片） · 本次费用 ¥0.0012（待核对）/)
 assert.match(await detail('张三').innerText(),/AI 建议：正文写天气很热，夏装更合适/)
 assert.equal(await dialog.getByRole('group',{name:'选择形象',exact:true}).getByRole('button',{name:/图2/}).getAttribute('aria-pressed'),'true')
 assert.equal(content('video'),aiInput);assert.equal(workflow.edges.length,0);await shot('ai-suggested-dark')
 await page.setViewportSize({width:390,height:844});await shot('ai-suggested-mobile');await fits()
 await page.setViewportSize({width:1440,height:1000})
 await dialog.getByRole('group',{name:'选择形象',exact:true}).getByRole('button',{name:/图1/}).click()
 assert.equal(await aiPanel.getByRole('button',{name:'开始匹配（0 项）',exact:true}).isDisabled(),true)
 await dialog.getByRole('group',{name:'选择形象',exact:true}).getByRole('button',{name:/图2/}).click()
 await confirm().click();await until(async()=>await dialog.count()===0);await page.keyboard.press('Escape');await save()
 await until(()=>workflow.edges.length===1);assert.deepEqual(workflow.edges.map(edge=>edge.from),['summer'])
 assert.equal(content('video'),'参考图：张三（夏装）={{图片:summer:图2}}\n\n【角色介绍】\n张三{{图片:summer:图2}}：站在院子里，天气很热。')
 checks.push('AI suggestions only preselect with a visible reason and cost; a manual pick removes the row from AI, and the result is written only after confirmation')
 assert.deepEqual(errors,[])
 const result={ok:true,mode:origin?'published static assets + local fixture APIs':'local built app + local fixture APIs',checks,saves:saves.length,errors,noGeneration:true}
 writeFileSync(resolve(out,label+'-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))
}catch(e){await shot('failure');writeFileSync(resolve(out,label+'-failure.txt'),await page.locator('body').innerText());console.error({checks,errors});throw e}
finally{await browser.close();await new Promise(resolve=>server.close(resolve))}

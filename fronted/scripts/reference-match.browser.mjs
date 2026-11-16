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
function mappedBody(prompt){
 assert.ok(prompt.startsWith('【参考图对应】\n'))
 const boundary=prompt.indexOf('\n\n');assert.ok(boundary>0)
 assert.ok(prompt.slice(0,boundary).endsWith('保持以上人物、场景与道具的外观与对应参考图一致；参考图中的文字、拼版边框与标注不入画。'))
 return prompt.slice(boundary+2)
}
async function until(fn){for(let i=0;i<200;i++){if(await fn())return;await pause(50)}assert.fail('Timed out waiting for fixture')}
async function shot(name){await page.screenshot({path:resolve(out,label+'-'+name+'.png'),animations:'disabled'})}
async function open(nodeId){
 await page.getByRole('button',{name:'居中显示全部任务',exact:true}).click()
 const card=page.locator(`[data-node-id="${nodeId}"]`);await card.waitFor();const box=await card.boundingBox();await page.mouse.click(box.x+box.width*.5,box.y+box.height*.55)
 const panel=page.getByRole('region',{name:nodeId==='video'?'视频任务编辑器':'图片任务编辑器',exact:true});await panel.waitFor();return panel
}
async function save(){await page.keyboard.press('Control+s');await pause(400)}
const content=nodeId=>{const node=workflow.nodes.find(n=>n.id===nodeId);return nodeId==='image'?node.image.prompt:node.videoInputOverride??node.input}
try{
 await page.goto(base+'/#/storyboard-flow');await page.getByRole('navigation',{name:'画布创建工具'}).waitFor()
 assert.equal(page.url(),base+'/#/storyboard-flow')
 assert.equal(await page.title(),'漫剧造梦场');assert.equal(await page.locator('vite-error-overlay').count(),0)
 let panel=await open('video');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await dialog.getByRole('checkbox').count(),3);assert.ok(await confirm().isDisabled())
 assert.match(await dialog.innerText(),/还有 3 项待指定图片/)
 assert.equal(await dialog.getByRole('combobox',{name:'参考图片 1',exact:true}).inputValue(),'')
 assert.equal(await dialog.getByRole('combobox',{name:'参考类型 1',exact:true}).inputValue(),'scene')
 assert.equal(await dialog.getByRole('combobox',{name:'参考类型 2',exact:true}).inputValue(),'person')
 assert.equal(await dialog.getByRole('combobox',{name:'参考类型 3',exact:true}).inputValue(),'person')
 await shot('pending-dark')
 await dialog.getByRole('combobox',{name:'参考图片 1',exact:true}).selectOption('node:night')
 await dialog.getByRole('combobox',{name:'参考图片 2',exact:true}).selectOption('node:actor')
 await dialog.getByRole('button',{name:/^选择 .*人物 欧阳锋/}).click()
 assert.equal(await confirm().isDisabled(),false)
 await dialog.getByText('查看替换后的正文（5 处）',{exact:true}).click()
 assert.match(await dialog.locator('pre').innerText(),/@场景 营地·石台 夜间/)
 await dialog.getByRole('button',{name:'取消',exact:true}).click();await save()
 assert.equal(workflow.edges.length,0);assert.equal(content('video'),input)
 checks.push('opening, selecting candidates and previewing never mutate references; Cancel leaves the graph intact')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 await dialog.getByRole('combobox',{name:'参考图片 1',exact:true}).selectOption('node:day')
 await dialog.getByRole('combobox',{name:'参考图片 2',exact:true}).selectOption('node:actor')
 const search=dialog.getByRole('searchbox',{name:'搜索参考图'})
 await search.fill('林昭');assert.ok(await confirm().isDisabled());assert.match(await dialog.innerText(),/含搜索隐藏的 2 项/)
 await dialog.getByRole('button',{name:'清空搜索',exact:true}).click()
 await dialog.getByRole('button',{name:/^选择 .*人物 欧阳锋/}).click();assert.equal(await confirm().isDisabled(),false)
 await dialog.getByRole('combobox',{name:'参考类型 2',exact:true}).selectOption('prop')
 await dialog.getByRole('textbox',{name:'对应名称 2',exact:true}).fill('林昭=造型')
 await confirm().click();await dialog.getByRole('alert').waitFor()
 assert.match(await dialog.getByRole('alert').innerText(),/等号/)
 assert.equal(workflow.edges.length,0);assert.equal(content('video'),input)
 await dialog.getByRole('textbox',{name:'对应名称 2',exact:true}).fill('林昭，造型')
 await dialog.getByText('查看替换后的正文（5 处）',{exact:true}).click();assert.match(await dialog.locator('pre').innerText(),/@场景 营地·石台 日间/)
 const groupedPreview=await dialog.locator('pre').innerText()
 assert.ok(groupedPreview.startsWith('【参考图对应】\n人物：'))
 assert.match(groupedPreview,/场景：\n.*= @场景 营地·石台 日间（只参考空间结构、材质与光线，不使用图中人物）/)
 assert.match(groupedPreview,/道具：\n林昭，造型 = @人物 林昭 古装（只参考形状、材质与颜色）/)
 assert.ok(groupedPreview.includes('参考图中的文字、拼版边框与标注不入画。'))
 await shot('selected-dark')
 checks.push('all ambiguous items require explicit selection, including hidden search results; replacing the chosen version updates the preview')
 await page.setViewportSize({width:390,height:844});await shot('selected-mobile')
 assert.equal(await page.getByRole('toolbar',{name:'视频操作',exact:true}).count(),0)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 assert.ok(await confirm().isVisible());assert.ok(await dialog.evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().bottom<=innerHeight))
 const narrowKind=dialog.getByRole('combobox',{name:'参考类型 1',exact:true})
 await narrowKind.scrollIntoViewIfNeeded();await narrowKind.selectOption('other')
 assert.match(await dialog.locator('pre').innerText(),/其他参考：\n营地 石台 = @场景 营地·石台 日间/)
 await narrowKind.selectOption('scene');await shot('types-mobile-dark')
 const typeBox=await narrowKind.boundingBox(), rowsBox=await dialog.locator('div[data-scroll="true"]').first().boundingBox()
 assert.ok(typeBox.y>=rowsBox.y&&typeBox.y+typeBox.height<=rowsBox.y+rowsBox.height)
 await page.setViewportSize({width:1440,height:1000})
 await confirm().click();await until(async()=>await dialog.count()===0);await page.keyboard.press('Escape');await save()
 await until(()=>workflow.edges.length===3);const matched=content('video')
 const body=input.replaceAll('营地 石台.png','{{图片:day:场景 营地·石台 日间}}').replaceAll('林昭-古装.png','{{图片:actor:人物 林昭 古装}}').replaceAll('欧阳风.png','{{图片:typo:人物 欧阳锋}}')
 assert.equal(mappedBody(matched),body)
 await page.keyboard.press('Control+z');await save();await until(()=>workflow.edges.length===0);assert.equal(content('video'),input)
 await page.keyboard.press('Control+Shift+z');await save();await until(()=>workflow.edges.length===3);assert.equal(content('video'),matched)
 checks.push('confirmation applies exactly five filename replacements and three connections; one undo/redo restores both')
 await page.reload();await page.getByRole('navigation',{name:'画布创建工具'}).waitFor();panel=await open('video')
 await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await confirm().isDisabled(),false);assert.match(await dialog.innerText(),/替换 0 处文件名/)
 assert.equal(await dialog.getByRole('combobox',{name:'参考类型 2',exact:true}).inputValue(),'prop')
 assert.equal(await dialog.getByRole('textbox',{name:'对应名称 2',exact:true}).inputValue(),'林昭，造型')
 await dialog.getByText('查看替换后的正文（0 处）',{exact:true}).click()
 assert.ok((await dialog.locator('pre').innerText()).startsWith('【参考图对应】'))
 checks.push('type defaults follow scene/person introductions; manual prop and comma name survive refresh, repeated confirmation and the zero-replacement full prompt preview')
 await confirm().click();await page.keyboard.press('Escape');await save();assert.equal(content('video'),matched)
 checks.push('saved native references survive refresh and repeated matching without changes')
 await page.keyboard.press('Control+k');await page.getByRole('option',{name:'切换到浅色模式',exact:true}).click()
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click();await dialog.waitFor()
 assert.equal(await confirm().isDisabled(),true)
 await dialog.getByRole('button',{name:/^选择 .*人物 林昭 古装/}).click()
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
 assert.equal(await dialog.getByRole('checkbox').count(),2)
 assert.equal(await dialog.getByRole('combobox',{name:'参考图片 1',exact:true}).inputValue(),'node:actor')
 assert.equal(await dialog.getByRole('combobox',{name:'参考图片 2',exact:true}).inputValue(),'')
 assert.ok(await confirm().isDisabled());await shot('inline-pending-light')
 await dialog.getByRole('combobox',{name:'参考图片 2',exact:true}).selectOption('node:beast')
 await dialog.getByText('查看替换后的正文（2 处）',{exact:true}).click()
 assert.equal(await dialog.locator('pre mark').count(),2)
 assert.match(await dialog.locator('pre').innerText(),/林壮@人物 林壮（A级）/)
 assert.match(await dialog.locator('pre').innerText(),/四足大地吼@大地吼（G级）/)
 assert.match(await dialog.locator('pre').innerText(),/旁白（仅声音）/)
 assert.equal(content('video'),inlineInput);assert.equal(workflow.edges.length,0)
 await shot('inline-selected-light')
 await page.setViewportSize({width:390,height:844});await shot('inline-selected-mobile')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 assert.ok(await confirm().isVisible());assert.ok(await dialog.evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().bottom<=innerHeight))
 await dialog.getByRole('combobox',{name:'参考类型 1',exact:true}).scrollIntoViewIfNeeded()
 assert.equal(await dialog.getByRole('combobox',{name:'参考类型 1',exact:true}).inputValue(),'person')
 await shot('types-mobile-light')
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
 assert.equal(await confirm().isDisabled(),false);assert.match(await dialog.innerText(),/在 0 处介绍名称后插入/)
 assert.equal(await dialog.locator('details').count(),1)
 await dialog.getByText('查看替换后的正文（0 处）',{exact:true}).click()
 assert.ok((await dialog.locator('pre').innerText()).startsWith('【参考图对应】\n人物：'))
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
 assert.equal(await dialog.getByRole('checkbox').count(),4);assert.ok(await confirm().isDisabled())
 assert.match(await dialog.innerText(),/探索队族人/);assert.match(await dialog.innerText(),/待指定图片/)
 await dialog.getByRole('searchbox',{name:'搜索参考图'}).fill('林壮');assert.ok(await confirm().isDisabled())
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
 checks.push('all four subjects are listed, hidden unresolved group blocks confirmation; manual canvas selection searches all 47 images and paginates, cancel changes nothing')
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
 assert.match(await dialog.innerText(),/在 0 处介绍名称后插入/)
 await confirm().click();await page.keyboard.press('Escape');await save();assert.equal(content('video'),groupMatched)
 checks.push('manual canvas choice inserts a native stable chip after original group name, preserves timing/basis, supports one undo/redo and save/reload/repeat')
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click()
 await dialog.getByRole('button',{name:'本条不引用图片 探索队族人',exact:true}).click()
 assert.equal(await confirm().isDisabled(),false);await confirm().click();await page.keyboard.press('Escape');await save()
 assert.equal(content('image'),groupOnly);assert.equal(workflow.edges.length,4)
 checks.push('explicit skip resolves an unmatched subject and all-skipped confirmation is a no-op')
 panel=await open('image');await panel.getByRole('button',{name:'匹配参考图',exact:true}).click()
 await dialog.getByRole('button',{name:'为 探索队族人 选择图片',exact:true}).click();await dialog.getByRole('button',{name:'从资产库选择',exact:true}).click()
 const assetDialog=page.getByRole('dialog',{name:'从资产库选择参考图',exact:true})
 await assetDialog.waitFor();assert.equal(await dialog.count(),0)
 await page.keyboard.press('Escape');await dialog.waitFor();assert.ok(await dialog.getByRole('searchbox',{name:'搜索可选图片'}).isVisible())
 await page.keyboard.press('Escape');assert.ok(await confirm().isDisabled())
 await dialog.getByRole('button',{name:'为 探索队族人 选择图片',exact:true}).click();await dialog.getByRole('button',{name:'从资产库选择',exact:true}).click();await assetDialog.waitFor()
 await assetDialog.getByRole('textbox',{name:'搜索素材名称'}).fill('文件987')
 await assetDialog.getByText('文件987.png',{exact:true}).click()
 await assetDialog.getByRole('button',{name:'选用并返回核对'}).click();await dialog.waitFor()
 assert.match(await dialog.innerText(),/待添加/);assert.equal(await confirm().isDisabled(),false)
 assert.equal(content('image'),groupOnly);assert.equal(workflow.nodes.find(node=>node.id==='image').image.references?.length??0,0)
 await dialog.getByText('查看替换后的正文（1 处）',{exact:true}).click();await shot('library-staged')
 await page.setViewportSize({width:390,height:844});await shot('library-mobile')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.ok(await confirm().isVisible())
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
 assert.equal(await confirm().isDisabled(),false);assert.match(await dialog.innerText(),/在 0 处介绍名称后插入/)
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
 assert.deepEqual(errors,[])
 const result={ok:true,mode:origin?'published static assets + local fixture APIs':'local built app + local fixture APIs',checks,saves:saves.length,errors,noGeneration:true}
 writeFileSync(resolve(out,label+'-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2))
}catch(e){await shot('failure');writeFileSync(resolve(out,label+'-failure.txt'),await page.locator('body').innerText());console.error({checks,errors});throw e}
finally{await browser.close();await new Promise(resolve=>server.close(resolve))}

// Browser plugin not available. 本地后台静态页＋隔离接口，不连接生产。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'
const root = fileURLToPath(new URL('../dist', import.meta.url)), artifacts = resolve(tmpdir(), 'novel-agent-admin-qa'), errors = [], requests = []
mkdirSync(artifacts, { recursive: true })
let settings = { revision: 1, enabledSkills: ['canvas-help','canvas-read','canvas-edit'], models: [], defaultModel: 'test', costLimitMicros: 1000000 }, conflict = false
const catalog = { skills: [{ id: 'canvas-help', title: '画布使用帮助' },{ id: 'canvas-read', title: '画布只读分析' },{ id: 'canvas-edit', title: '画布操作' }], models: [{ ref: 'test', name: '验收文本', source: 'platform', capabilities: { tools: true }, inputPrice: '1', outputPrice: '2' }, { ref: 'ask-only', name: '问答型号', source: 'platform', capabilities: { tools: false }, inputPrice: '0.5', outputPrice: '1' }] }
const server = createServer((req,res) => {
  const p = new URL(req.url,'http://localhost').pathname, file = resolve(root,p.startsWith('/admin/assets/') ? p.slice(7) : 'index.html')
  if (!file.startsWith(root + sep) || !existsSync(file)) { res.statusCode=404;res.end();return }
  res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.ico':'image/x-icon'})[extname(file)] || 'application/octet-stream');res.end(readFileSync(file))
})
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}/admin/`, browser=await chromium.launch({channel:'chrome',headless:true})
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.route('**/api/**',async route=>{
    const request=route.request(),p=new URL(request.url()).pathname;let data={};const method=request.method()
    if(p==='/api/admin/me')data={id:1,role:'admin',nickname:'验收管理员'}
    else if(p==='/api/admin/me/permissions')data={superAdmin:true,permissions:[]}
    else if(p==='/api/admin/agent/settings'){
      if(method==='PUT'){const body=request.postDataJSON();requests.push(body);if(conflict||body.revision!==settings.revision)return route.fulfill({json:{code:150005,message:'设置已更新，请重新加载后保存'}});settings={...body,revision:settings.revision+1};data=settings}
      else data={settings,catalog}
    } else if(p==='/api/admin/workflow-concurrency')data={perUser:2,perProvider:4,revision:1}
    else if(p==='/api/admin/example-canvas')data={enabled:false,sourceUserId:0,sourceWorkflowId:'',revision:'1',name:'',nodeCount:0}
    else if(p==='/api/admin/mail-settings')data={enabled:false,host:'',user:'',port:'465',fromName:'漫剧造梦场'}
    else if(p==='/api/admin/users')data={list:[],total:0,page:1,pageSize:20}
    else if(p.includes('usage-records'))data={list:[],total:0,page:1,pageSize:20}
    else if(p.includes('browser-video-pool'))data={enabled:false,accounts:[],queued:0,active:0,prices:{}}
    else if(p.includes('model-routes'))data={groups:[],providers:[],textModels:[],imageModels:[],videoModels:[]}
    else if(p.includes('system-monitor'))data={disks:[],warnings:[]}
    await route.fulfill({json:{code:0,message:'ok',data}})
  })
  await page.goto(base+'#/settings/agent');const panel=page.getByRole('region',{name:'智能助手设置',exact:true});await panel.waitFor();assert.match(await page.title(),/漫剧造梦场/);assert.equal(new URL(page.url()).hash,'#/settings/agent')
  await panel.getByLabel('单次对话费用上限（元）').fill('0.5');await panel.getByLabel('画布操作').uncheck();await panel.getByRole('checkbox',{name:/验收文本/}).check();await panel.getByRole('button',{name:'保存助手设置',exact:true}).click();await panel.getByRole('status').waitFor()
  assert.equal(requests.length,1);assert.equal(requests[0].revision,1);assert.equal(settings.costLimitMicros,500000);assert.deepEqual(settings.models,['test']);assert.ok(!settings.enabledSkills.includes('canvas-edit'))
  await page.screenshot({path:resolve(artifacts,'settings-agent-light-1440.png')})
  conflict=true;await panel.getByLabel('单次对话费用上限（元）').fill('0.6');await panel.getByRole('button',{name:'保存助手设置',exact:true}).click();await panel.getByRole('alert').filter({hasText:'设置已更新'}).waitFor();assert.equal(settings.costLimitMicros,500000)
  conflict=false;await panel.getByRole('button',{name:'重新加载助手设置'}).click();await page.waitForFunction(()=>document.querySelector('input[type=number][max="100"]')?.value==='0.5')
  await page.setViewportSize({width:440,height:900});await page.evaluate(()=>{document.documentElement.dataset.theme='dark'});await page.screenshot({path:resolve(artifacts,'settings-agent-dark-440.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
  assert.equal(await page.locator('vite-error-overlay').count(),0);assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:['direct route','skills and model allowlist','default model','micro-yuan limit','revision conflict preserves settings','reload','1440 light / 440 dark','no overlay or console errors'],artifacts},null,2))
}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}

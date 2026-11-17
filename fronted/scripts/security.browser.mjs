// Browser plugin not available; isolated CLI browser regression: no production credentials or paid generation.
import assert from 'node:assert/strict'
import http from 'node:http'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtemp,readFile,mkdir} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {verifyModelSettings} from './security-models.browser.mjs'
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..')
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE||path.join(repo,'services/doubao-host/node_modules/playwright/index.mjs')).href)
const qa=process.env.SECURITY_QA_DIR||path.join(os.tmpdir(),'novel-security-20261108')
await mkdir(qa,{recursive:true})
execFileSync('go',['build','-o',path.join(qa,'server.exe'),'.'],{cwd:path.join(repo,'backend'),windowsHide:true,stdio:'pipe'})
const data=await mkdtemp(path.join(qa,'isolated-'))
let backendOrigin
const mime=file=>file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.ico')?'image/x-icon':file.endsWith('.png')?'image/png':'text/html'
async function host(admin){
 const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://local')
  if(u.pathname.startsWith('/api/')){
   // 代理只在尚未发出响应头时回 502；已开始转发（如钱包 SSE 长连接）时上游中断只能断开本连接，
   // 浏览器断开时同时中止上游请求，避免关闭阶段重复 writeHead 抛出 ERR_HTTP_HEADERS_SENT。
   const proxy=http.request(backendOrigin+req.url,{method:req.method,headers:{...req.headers,host:req.headers.host,'x-real-ip':'127.0.0.1'}},response=>{
    if(res.destroyed){response.destroy();return}
    res.writeHead(response.statusCode,response.headers);response.on('error',()=>res.destroy());response.pipe(res)
   })
   proxy.on('error',()=>{if(res.headersSent||res.destroyed)res.destroy();else{res.writeHead(502);res.end()}})
   res.on('close',()=>{if(!res.writableFinished)proxy.destroy()})
   req.on('error',()=>proxy.destroy())
   req.pipe(proxy);return
  }
  const dist=path.join(repo,admin?'admin/dist':'fronted/dist')
  const relative=admin?u.pathname.replace(/^\/admin\/?/,''):u.pathname.slice(1)
  const file=relative.startsWith('assets/')?path.join(dist,relative):path.join(dist,'index.html')
  try{res.setHeader('Content-Type',mime(file));res.end(await readFile(file))}catch{res.writeHead(404);res.end()}
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r));return {server,origin:`http://127.0.0.1:${server.address().port}`}
}
const user=await host(false),admin=await host(true)
const portServer=http.createServer();await new Promise(r=>portServer.listen(0,'127.0.0.1',r));const port=portServer.address().port;await new Promise(r=>portServer.close(r))
backendOrigin=`http://127.0.0.1:${port}`
const child=spawn(path.join(qa,'server.exe'),[],{cwd:data,windowsHide:true,env:{...process.env,BIND_HOST:'127.0.0.1',PORT:String(port),PUBLIC_ORIGIN:user.origin,ADMIN_ORIGIN:admin.origin,CORS_ORIGINS:`${user.origin},${admin.origin}`,SESSION_COOKIE_SECURE:'false',ALLOW_DEV_CODE:'true',ADMIN_INIT_EMAIL:'admin@fixture.test',ADMIN_INIT_PASSWORD:'FixtureAdmin123',DATABASE_URL:'',ASSET_STORAGE:'local',USER_DATA:path.join(data,'users'),WORKFLOW_DATA:path.join(data,'workflow'),ASSET_DATA:path.join(data,'assets'),PRESET_DATA:path.join(data,'presets'),BROWSER_HOST_SOCKET:'',BROWSER_HOST_ORIGIN:'',SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:'',AI_API_KEY:''},stdio:['ignore','pipe','pipe']})
let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c)
let browser,result,failure
try{
 for(let i=0;i<100;i++){try{if((await fetch(backendOrigin+'/api/health')).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 const body=async(url,data)=>{const r=await fetch(user.origin+url,{method:'POST',headers:{'Content-Type':'application/json',Origin:user.origin},body:JSON.stringify(data)});const j=await r.json();assert.equal(j.code,0,j.message);return j.data}
 const code=await body('/api/users/code',{target:'viewer@fixture.test',scene:'register'})
 const created=await body('/api/users/register',{account:'viewer@fixture.test',code:code.devCode,password:'FixtureUser123'})
 assert.equal(created.token,undefined)
 browser=await chromium.launch({channel:'chrome',headless:true})
 const seed=await browser.newContext()
 const seedLogin=await seed.request.post(user.origin+'/api/users/login',{headers:{Origin:user.origin},data:{mode:'password',account:'viewer@fixture.test',password:'FixtureUser123'}})
 assert.equal(seedLogin.status(),200)
 const seedCanvas=await seed.request.post(user.origin+'/api/workflows',{headers:{Origin:user.origin},data:{name:'只读画布验收'}})
 assert.equal(seedCanvas.status(),200)
 const seedWorkflow=(await seedCanvas.json()).data.workflow.id
 await seed.close()
 const context=await browser.newContext({viewport:{width:1440,height:1000}})
 const login=await context.request.post(admin.origin+'/api/admin/login',{headers:{Origin:admin.origin},data:{mode:'password',account:'admin@fixture.test',password:'FixtureAdmin123'}})
 assert.equal(login.status(),200);assert.equal((await login.json()).data.token,undefined)
 const sessionCookie=(await context.cookies()).find(c=>c.name==='__Host-qzt_admin_session')
 assert.ok(sessionCookie);assert.equal(sessionCookie.path,'/');assert.equal(sessionCookie.secure,true);assert.equal(sessionCookie.httpOnly,true)
 const cross=await context.request.get(admin.origin+'/api/admin/me',{headers:{Origin:user.origin,'Sec-Fetch-Site':'same-site'}});assert.equal(cross.status(),403)
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
 page.on('console',m=>{if(m.type()==='error'&&!/401|403|429/.test(m.text()))errors.push(`${m.text()} (${m.location().url})`)})
 await page.goto(admin.origin+'/admin/#/users')
 await page.getByRole('button',{name:'查看内容',exact:true}).first().waitFor()
 const rows=page.getByRole('row').filter({has:page.getByText(created.user.nickname,{exact:true})})
 await rows.getByRole('button',{name:'查看内容',exact:true}).click()
 const iframe=page.locator('iframe');await iframe.waitFor()
 const frame=await iframe.elementHandle().then(el=>el.contentFrame())
 await frame.waitForURL(u=>u.hash==='#/assets')
 await frame.getByRole('navigation',{name:'全局导航'}).waitFor()
 assert.equal(await frame.getByRole('button',{name:'编辑器',exact:true}).count(),0)
 assert.equal(await page.getByRole('button',{name:'查看工作台',exact:true}).count(),0)
 await frame.waitForFunction(()=>document.body.innerText.length>60)
 assert.ok(frame.url().startsWith(user.origin));assert.ok(!frame.url().includes('viewGrant='))
 const text=await frame.locator('body').innerText();assert.ok(text.length>60)
 const apiResult=await frame.evaluate(async()=>{
  const id=new URLSearchParams(location.search).get('viewSession');const base=`/api/user-view/${id}/data/`;
  const me=await fetch(base+'users/me').then(r=>r.json());const mutate=await fetch(base+'workflows/foo/run',{method:'POST'});const retired=await fetch(base+'workspace/tree');return {id,me:me.data.id,mutate:mutate.status,retired:retired.status}
 })
 assert.equal(apiResult.me,created.user.id);assert.equal(apiResult.mutate,403)
 assert.equal(apiResult.retired,403)
 await page.screenshot({path:path.join(qa,'admin-view-desktop.png')})
 await page.getByRole('button',{name:'查看画布',exact:true}).click()
 await page.frameLocator('iframe').getByLabel('画布顶部工具栏',{exact:true}).waitFor()
 await page.getByRole('button',{name:'查看资产库',exact:true}).click()
 await page.frameLocator('iframe').getByRole('navigation',{name:'全局导航'}).waitFor()
 await Promise.all([page.waitForResponse(r=>r.url().includes('/api/admin/view-sessions/')&&r.request().method()==='DELETE'),page.getByRole('button',{name:'关闭内容查看'}).click()])
 const denied=await context.request.get(`${user.origin}/api/user-view/${apiResult.id}/data/users/me`);assert.equal(denied.status(),401)
 assert.deepEqual(errors,[])
 const guest=await browser.newContext({viewport:{width:390,height:844}});const auth=await guest.newPage();const authErrors=[];auth.on('pageerror',e=>authErrors.push(e.message))
 let sends=0
 const challenge=await body('/api/users/code-challenge',{target:'captcha@fixture.test',scene:'login'})
 await auth.route('**/api/users/code',async route=>{sends++;if(sends===1)return route.fulfill({status:429,json:{code:20023,message:'请完成图形验证后再发送验证码'}});assert.equal(route.request().postDataJSON().captchaAnswer,'123456');await route.fulfill({json:{code:0,data:{message:'如账号有效且符合条件，将收到验证码，请稍后查收'}}})})
 await auth.route('**/api/users/code-challenge',route=>route.fulfill({json:{code:0,data:{id:'fixture-proof',image:challenge.image}}}))
 await auth.goto(user.origin+'/#/auth');await auth.getByRole('button',{name:'验证码登录',exact:true}).click()
 await auth.getByPlaceholder('请输入手机号或邮箱').fill('captcha@fixture.test');await auth.getByRole('button',{name:'获取验证码',exact:true}).click()
 await auth.getByRole('dialog',{name:'图形验证'}).waitFor();await auth.screenshot({path:path.join(qa,'captcha-mobile.png')})
 await auth.getByLabel('图片中的数字').fill('123456');await auth.getByRole('button',{name:'验证并发送'}).click()
 await auth.getByRole('dialog',{name:'图形验证'}).waitFor({state:'hidden'})
 await auth.getByRole('status').filter({hasText:'如账号有效'}).waitFor();assert.equal(sends,2);assert.deepEqual(authErrors,[])

 // Password challenge integration on both frontends; only proof generation is
 // mocked here, correctness/binding/single-use are covered by backend tests.
 const ag=await browser.newContext({viewport:{width:1280,height:900}}),ap=await ag.newPage()
 const adminErrors=[];ap.on('pageerror',e=>adminErrors.push(e.message))
 let adminAttempts=0
 await ap.route('**/api/admin/login-challenge',route=>route.fulfill({json:{code:0,data:{id:'admin-proof',image:challenge.image}}}))
 await ap.route('**/api/admin/login',async route=>{
  if(++adminAttempts===1)return route.fulfill({status:429,json:{code:20025,message:'请完成图形验证后再登录'}})
  assert.equal(route.request().postDataJSON().captchaId,'admin-proof');assert.equal(route.request().postDataJSON().captchaAnswer,'123456')
  return route.fulfill({response:await route.fetch()})
 })
 await ap.goto(admin.origin+'/admin/')
 await ap.getByPlaceholder('手机号或邮箱',{exact:true}).fill('admin@fixture.test')
 await ap.getByPlaceholder('请输入密码',{exact:true}).fill('FixtureAdmin123')
 await ap.getByRole('button',{name:'进入管理工作站',exact:true}).click()
 await ap.getByLabel('图片中的数字').waitFor()
 await ap.screenshot({path:path.join(qa,'admin-password-challenge.png')})
 await ap.getByLabel('图片中的数字').fill('123456')
 await ap.getByRole('button',{name:'进入管理工作站',exact:true}).click()
 await ap.getByTitle('退出登录',{exact:true}).waitFor()
 assert.equal(adminAttempts,2);assert.deepEqual(adminErrors,[])
 await auth.getByRole('button',{name:'密码登录',exact:true}).click()
 let userAttempts=0
 await auth.route('**/api/users/login-challenge',route=>route.fulfill({json:{code:0,data:{id:'user-proof',image:challenge.image}}}))
 await auth.route('**/api/users/login',async route=>{
  if(++userAttempts===1)return route.fulfill({status:429,json:{code:20025,message:'请完成图形验证后再登录'}})
  assert.equal(route.request().postDataJSON().captchaId,'user-proof');assert.equal(route.request().postDataJSON().captchaAnswer,'123456')
  return route.fulfill({response:await route.fetch()})
 })
 await auth.getByPlaceholder('请输入手机号或邮箱').fill('viewer@fixture.test')
 await auth.getByPlaceholder('请输入密码',{exact:true}).fill('FixtureUser123')
 await auth.getByRole('button',{name:/进入漫剧造梦场/}).click()
 await auth.getByRole('dialog',{name:'图形验证'}).waitFor()
 await auth.screenshot({path:path.join(qa,'user-password-challenge-mobile.png')})
 await auth.getByLabel('图片中的数字').fill('123456')
 await auth.getByRole('button',{name:'验证并登录',exact:true}).click()
 await auth.getByRole('dialog',{name:'图形验证'}).waitFor({state:'hidden'})
 assert.equal(userAttempts,2);assert.deepEqual(authErrors,[])
 await auth.waitForURL(u=>u.hash==='#/assets')
 for (const hash of ['', '#/workbench']) {
  await auth.goto(user.origin+'/'+hash)
  const nav=auth.getByRole('navigation',{name:'全局导航'})
  await nav.getByRole('button',{name:'资产库',exact:true}).waitFor()
  assert.equal(await nav.getByRole('button',{name:'资产库',exact:true}).getAttribute('aria-current'),'page')
  assert.equal(await nav.getByRole('button',{name:'编辑器',exact:true}).count(),0)
  assert.equal(await auth.locator('vite-error-overlay').count(),0)
  await auth.locator('[data-page-loading]').waitFor({state:'hidden'})
  await auth.getByText('这里还没有资产',{exact:false}).waitFor()
  assert.equal(await auth.title(),'漫剧造梦场')
 }
 await auth.screenshot({path:path.join(qa,'editor-removed-mobile.png')})
 await auth.setViewportSize({width:1440,height:1000})
 await auth.getByRole('button',{name:'使用文档',exact:true}).click()
 await auth.getByRole('heading',{name:'使用文档',exact:true}).waitFor()
 assert.equal(await auth.getByRole('navigation',{name:'文档目录'}).getByRole('link',{name:/编辑器/}).count(),0)
 for (const [method,endpoint] of [['GET','/api/workspace/tree'],['GET','/api/workspace/file?path=test.md'],['PUT','/api/workspace/file'],['POST','/api/workspace/entries'],['GET','/api/remote/file?path=/test.md'],['PUT','/api/remote/file'],['GET','/api/remote/search?q=test']]) {
  const response=await guest.request.fetch(user.origin+endpoint,{method,headers:{Origin:user.origin}})
  assert.equal(response.status(),404,method+' '+endpoint)
 }
 const content=await context.request.get(admin.origin+`/api/admin/users/${created.user.id}/content`)
 assert.equal(content.status(),200)
 assert.equal(Object.hasOwn((await content.json()).data,'workspace'),false)
 await auth.getByRole('button',{name:'资产库',exact:true}).click()
 await auth.waitForURL(u=>u.hash==='#/assets')
 await auth.locator('nav[aria-label="全局导航"] button[aria-current="page"]').filter({hasText:'资产库'}).waitFor()
 await auth.getByText('这里还没有资产',{exact:false}).waitFor()
 await auth.screenshot({path:path.join(qa,'editor-removed-desktop.png')})
 const modelChecks=await verifyModelSettings({page,context,auth,guest,adminOrigin:admin.origin,userOrigin:user.origin,qa,workflowId:seedWorkflow})
 assert.deepEqual(errors,[]);assert.deepEqual(authErrors,[])
 result={checks:['real-cookie-admin-login-no-token','cross-origin-admin-blocked','separate-origin-readonly-view','one-use-grant-scrubbed','mutation-blocked','close-revokes-view','captcha-ui-single-submit','host-prefixed-admin-cookie','admin-password-challenge','user-password-challenge','editor-removed-from-navigation-and-docs','login-and-legacy-route-open-assets','retired-apis-return-404','retired-view-denied','admin-content-excludes-workspace','viewer-switches-assets-and-canvas',...modelChecks],screenshots:[path.join(qa,'admin-view-desktop.png'),path.join(qa,'editor-removed-desktop.png'),path.join(qa,'editor-removed-mobile.png')]}
}catch(error){failure=error}
// 先关浏览器，再关代理（含仍打开的长连接），最后结束隔离后端并等待退出；任一步失败都不算通过。
const cleanup=[]
const step=async(name,fn)=>{try{await fn()}catch(error){cleanup.push(`${name}: ${error?.message??error}`)}}
await step('browser',async()=>{await browser?.close();if(browser?.isConnected())throw Error('browser still connected')})
for(const [name,item] of [['user-proxy',user],['admin-proxy',admin]])await step(name,()=>new Promise((resolve,reject)=>{item.server.closeAllConnections();item.server.close(error=>error?reject(error):resolve())}))
await step('backend',async()=>{
 if(child.exitCode===null&&child.signalCode===null){let timer;const exited=new Promise(r=>child.once('exit',r));child.kill();try{await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('backend did not exit')),10000)})])}finally{clearTimeout(timer)}}
})
if(failure){if(cleanup.length)console.error('cleanup failures:',cleanup);throw failure}
assert.deepEqual(cleanup,[],'清理阶段失败')
console.log(JSON.stringify({passed:true,...result,cleanup:{browser:'closed',proxies:'closed',backend:`exited ${child.exitCode??child.signalCode}`}}))

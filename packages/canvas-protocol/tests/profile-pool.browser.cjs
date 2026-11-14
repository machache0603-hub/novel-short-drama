'use strict';
// 真实 Electron、Chrome 扩展和辅助程序管理的 Chrome；全部生成接口为隔离夹具。
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../..');
const {_electron,chromium}=require(require.resolve('playwright',{paths:[path.join(root,'services/doubao-host')]}));
const references=require('./reference-browser-fixture.cjs');
const copy=value=>structuredClone(value),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,timeout=90000){const end=Date.now()+timeout;while(!await predicate()){assert.ok(Date.now()<end,'timed out waiting for isolated profile pool');await pause(100);}}

// 此函数会在隔离 Electron 主进程中运行，不读取任何真实网页或账户。
function installFixture(input){
 const {app}=require('electron'),fs=require('node:fs'),crypto=require('node:crypto');
 const state=globalThis.__profilePoolFixture={creates:0,submits:0,workspaces:{},registrations:[],nativeUploads:[],activeUploads:0,peakUploads:0,blocked:[],references:input.references,sdk:input.sdk,base:input.base};
 const http=require('node:http'),actualCreateServer=http.createServer;
 state.localRequests=[];
 http.createServer=function(listener){return actualCreateServer.call(this,(req,res)=>{const row={path:req.url,method:req.method,hasOrigin:!!req.headers.origin,hasExtensionId:!!req.headers['x-canvas-extension-id'],hasAuthorization:!!req.headers.authorization};state.localRequests.push(row);res.once('finish',()=>{row.status=res.statusCode;});return listener(req,res);});};
 const movie=workspace=>Buffer.from('0000ftypisom0000000000000000'+workspace);
 const packet=data=>({body:JSON.stringify({code:0,data}),mime:'application/json'});
 async function upstream(url,body,headers){
  if(headers&&Object.keys(headers).some(k=>k.toLowerCase()==='authorization'))throw Error('credential_escape');
  if(url.origin==='https://media.doubaocdn.com')return {body:movie(url.pathname.slice(1,-4)),mime:'video/mp4'};
  if(url.origin!=='https://www.doubao.com'){state.blocked.push(url.origin);throw Error('unexpected_remote_origin');}
  if(url.pathname.startsWith('/chat/'))return {body:'<!doctype html><title>Isolated managed profile</title><script>'+state.sdk+';fetch("/samantha/environment?aid=fixture&device_id=local-profile")</script>',mime:'text/html'};
  if(url.pathname==='/favicon.ico')return {body:'',mime:'image/x-icon'};
  if(url.pathname.startsWith('/samantha/'))return packet({});
  if(url.pathname==='/fixture/native-upload'){state.nativeUploads.push(url.searchParams.get('kind'));state.peakUploads=Math.max(state.peakUploads,++state.activeUploads);if(input.fullReferences)await new Promise(resolve=>setTimeout(resolve,500));state.activeUploads--;return packet({});}
  if(url.pathname==='/alice/resource/register'){const resource=body.resource_list[0];state.registrations.push(resource);return packet({[resource.uri]:{resource_id:'resource-'+state.registrations.length}});}
  if(url.pathname.endsWith('/doc/create')){const workspace='workspace'+(++state.creates);state.workspaces[workspace]={};return packet({conversation_id:'conversation-'+workspace,snapshot:{canvas_workspace_id:workspace}});}
  const workspace=body?.req?.canvas_workspace_id,record=state.workspaces[workspace];
  if(!record)throw Error('unknown_fixture_workspace');
  if(url.pathname.endsWith('/doc/get'))return packet({snapshot:{canvas_workspace_id:workspace,version:'3',doc:{items:record.node?{[record.node.id]:record.node}:{}}},idgen_session:'Abc1234567'});
  if(url.pathname.endsWith('/doc/actions')){assertFixture(!record.node,'duplicate_node');record.node=body.req.actions[0].target_item;return packet({is_success:true,results:[{result_code:0,result_item:record.node}]});}
  if(url.pathname.endsWith('/tool/exec')){
   assertFixture(!record.submitted,'duplicate_submit');record.submitted=true;state.submits++;
   record.node.asset={status:1,gen_task_info:{request_id:body.req.execute_request.request_id,extras:{canvas_id:'task-'+workspace,canvas_sub_id:'sub-'+workspace}},video_info:{video_model:JSON.stringify({video_list:{main:{main_url:movieUrl(workspace)}}})}};
   record.operation=body.req.execute_request.operation;
   return packet({canvas_workspace_id:workspace,binding_item:record.node,task_snapshot:{request_id:body.req.execute_request.request_id}});
  }
  throw Error('unexpected_fixture_path');
 }
 function assertFixture(value,message){if(!value)throw Error(message);}
 function movieUrl(workspace){return Buffer.from('https://media.doubaocdn.com/'+workspace+'.mp4?lr=unwatermarked').toString('base64');}
 app.on('session-created',session=>{
  session.protocol.handle('https',async request=>{
   try{let body;if(request.method==='POST'&&!new URL(request.url).pathname.includes('/fixture/native-upload'))body=await request.json();const value=await upstream(new URL(request.url),body,Object.fromEntries(request.headers));return new Response(value.body,{headers:{'content-type':value.mime}});}catch{state.blocked.push('fixture_failed');return new Response('fixture failed',{status:500});}
  });
 });
 const actualFetch=globalThis.fetch;
 globalThis.fetch=(url,options)=>{
  const value=new URL(String(url));
  if(value.origin==='https://media.doubaocdn.com'){assertFixture(!new Headers(options?.headers).has('authorization'),'credential_escape');return Promise.resolve(new Response(movie(value.pathname.slice(1,-4)),{headers:{'content-type':'video/mp4'}}));}
  if(value.origin!==state.base){state.blocked.push(value.origin);return Promise.reject(Error('fixture_network_blocked'));}
  return actualFetch(url,options);
 };
 const module=require(input.chromeModule),originalFactory=module.createChromeProfilePages;
 state.chromeDrivers=[];
 module.createChromeProfilePages=options=>{const driver=originalFactory({...options,headless:true});state.chromeDrivers.push(driver);return driver;};
 const originalCall=module.CDP.prototype.call;
 module.CDP.prototype.call=async function(method,params={},sessionId){
  if(method==='Page.navigate'){
   if(!this.__fixtureSessions){this.__fixtureSessions=new Set();this.on('message',message=>{
    if(message.method!=='Fetch.requestPaused')return;
    void(async()=>{
     const req=message.params.request;let body;try{body=JSON.parse(req.postData||'null');}catch{}
     try{const reply=await upstream(new URL(req.url),body,req.headers);await originalCall.call(this,'Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'content-type',value:reply.mime}],body:Buffer.from(reply.body).toString('base64')},message.sessionId);}catch{state.blocked.push('fixture_failed');await originalCall.call(this,'Fetch.failRequest',{requestId:message.params.requestId,errorReason:'BlockedByClient'},message.sessionId);}
    })().catch(()=>state.blocked.push('fixture_failed'));
   });}
   if(!this.__fixtureSessions.has(sessionId)){this.__fixtureSessions.add(sessionId);await originalCall.call(this,'Fetch.enable',{patterns:[{urlPattern:'*'}]},sessionId);}
  }
  return originalCall.call(this,method,params,sessionId);
 };
}

async function run(runtime){
 const index=process.argv.indexOf('--electron');assert.ok(index>=0,'--electron runtime required');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-pool-browser-'+runtime+'-'));
 const fullReferences=process.argv.includes('--all-references'),referenceFiles=await references.references({full:fullReferences}),jobs=new Map(),profiles=[],receipts=new Map(),permits=new Set(),uploads=[],errors=[];
 let sequence=0,application,context,extensionUI,ui,started=false,rotatedWhileOtherGenerating=false,referenceReads=0;
 const token='cv.isolated-profile-pool-token',device=runtime+'-pool-device';
 const movie=workspace=>Buffer.from('0000ftypisom0000000000000000'+workspace);
 const server=http.createServer(async(req,res)=>{
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const bytes=Buffer.concat(chunks);let body;try{body=JSON.parse(bytes);}catch{}
   let data=null;
   if(req.url.endsWith('/pair')){assert.equal(body.runtime,runtime);data={token,deviceId:device};}
   else{
    assert.equal(req.headers.authorization,'Bearer '+token);
    assert.equal(req.headers['x-canvas-client-version'],runtime==='chrome'?require('../../../extensions/doubao-canvas-bridge/manifest.json').version:require('../../../clients/desktop-canvas-helper/package.json').version);
    if(req.url==='/api/canvas-video/profiles')data={sequence,sessions:copy(profiles)};
    else if(req.url.endsWith('/profiles/acquire')){
     const replay=profiles.find(p=>p.createRequestId===body.requestId);
     if(replay)data=copy(replay);
     else if([...jobs.values()].some(j=>!j.sessionId)&&profiles.filter(p=>!p.closed).length<body.capacity){
      assert.equal(body.sequence,sequence+1);sequence++;
      if(sequence===3){const second=profiles[1];rotatedWhileOtherGenerating=[...jobs.values()].filter(j=>j.sessionId===second.id).every(j=>j.phase==='generating');assert.equal(second.closed,undefined);}
      data={id:'profile_fixture_'+String(sequence).padStart(16,'0'),deviceId:device,profileSequence:sequence,createRequestId:body.requestId,attempts:0,retired:false};profiles.push(copy(data));
     }
    }else if(req.url.includes('/profiles/')&&req.url.endsWith('/cleanup')){
     const id=req.url.split('/')[4],profile=profiles.find(p=>p.id===id);assert.ok(profile);
     const allowed=profile.retired&&[...jobs.values()].filter(j=>j.sessionId===id).every(j=>j.phase==='done');
     if(allowed&&body.confirm)profile.closed=true;
     data={sessionId:id,allowed,closed:profile.closed===true};
    }else if(req.url.endsWith('/claim-next')){
     const profile=profiles.find(p=>p.id===body.sessionId);
     if(!profile){assert.ok(!started||body.recoverOnly,'only managed profiles claim new jobs');res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({code:0,data:{job:null,session:{id:body.sessionId,attempts:0,retired:false}}}));return;}
     let job=receipts.has(body.requestId)?jobs.get(receipts.get(body.requestId)):[...jobs.values()].find(j=>!j.sessionId);
     const bound=[...jobs.values()].filter(j=>j.sessionId===profile.id);
     if(!receipts.has(body.requestId)&&(bound.length>=2||profile.retired))job=null;
     if(job){job.sessionId=profile.id;receipts.set(body.requestId,job.id);}
     data={job:job?copy(job):null,session:copy(profile)};
    }else{
     const id=req.url.match(/\/jobs\/([^/]+)/)?.[1],job=jobs.get(id);assert.ok(job);
     assert.equal(req.headers['x-canvas-session-id'],job.sessionId);
     if(req.url.includes('/references/')){
      const ref=referenceFiles.find(f=>req.url.endsWith('/'+f.reference.assetId));assert.ok(ref);referenceReads++;
      res.writeHead(200,{'content-type':ref.reference.mime,'content-length':ref.bytes.length});res.end(ref.bytes);return;
     }
     if(req.url.endsWith('/events')){job.phase=body.phase;if(body.checkpoint)job.checkpoint=copy(body.checkpoint);assert.ok(!['failed','attention','review'].includes(body.phase),JSON.stringify(body));}
     else if(req.url.endsWith('/permit')){
      const key=id+':'+body.stage;data={allowed:!permits.has(key)};
      if(data.allowed){permits.add(key);if(body.stage==='exec_intent'){const profile=profiles.find(p=>p.id===job.sessionId);profile.attempts++;profile.retired=profile.attempts>=2;assert.ok(profile.attempts<=2);}}
     }else if(req.url.endsWith('/result')){
      assert.equal(hash(bytes),hash(movie(job.checkpoint.workspaceId)));job.phase='done';uploads.push(id);
     }else data={...copy(job),reclaimable:job.phase==='done'};
    }
   }
   res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({code:0,data}));
  }catch(error){errors.push(error.message);res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({code:999}));}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const site='http://127.0.0.1:'+server.address().port;
 const entry=path.join(directory,'entry.cjs');
 const input={base:site,fullReferences,chromeModule:path.join(root,'clients/desktop-canvas-helper/app/chrome-profile-pages.cjs'),references:referenceFiles.map(f=>f.reference),sdk:references.pageScript(fullReferences?referenceFiles.map(f=>f.reference):undefined)};
 await fs.writeFile(entry,'('+installFixture.toString()+')('+JSON.stringify(input)+');\nrequire('+JSON.stringify(path.join(root,'clients/desktop-canvas-helper/app/main.cjs'))+');\n');
 let observer;
 try{
  application=await _electron.launch({executablePath:process.argv[index+1],args:[entry,'--data-dir='+path.join(directory,'data')],timeout:30000});ui=await application.firstWindow();
  ui.on('pageerror',error=>errors.push(error.message));
  if(runtime==='electron'){
   await ui.locator('#code').fill(JSON.stringify({site,code:'isolated-pool'}));await ui.locator('#pair').click();
   await until(async()=>(await ui.evaluate(()=>window.canvasHelper.state())).connected);
   await ui.locator('#profile-capacity').fill('2');await ui.locator('#profile-apply').click();
   await until(async()=>(await ui.evaluate(()=>window.canvasHelper.state())).profilePool?.capacity===2);
  }else{
   const extension=path.join(directory,'extension');await fs.cp(path.join(root,'extensions/doubao-canvas-bridge'),extension,{recursive:true,filter:p=>!p.includes(path.sep+'tests')});
   const manifestPath=path.join(extension,'manifest.json'),manifest=JSON.parse(await fs.readFile(manifestPath,'utf8'));manifest.host_permissions.push(site+'/*','http://127.0.0.1/*');await fs.writeFile(manifestPath,JSON.stringify(manifest));
   await fs.mkdir(path.join(extension,'shared'),{recursive:true});for(const name of ['upload-diagnostics.js','core.js','client.js','references.js','reference-transfer.js','progress.js','scheduler.js'])await fs.copyFile(path.join(root,'packages/canvas-protocol',name),path.join(extension,'shared',name));
   context=await chromium.launchPersistentContext(path.join(directory,'extension-profile'),{channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--host-resolver-rules=MAP www.doubao.com ~NOTFOUND, MAP media.doubaocdn.com ~NOTFOUND']});
   const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');extensionUI=await context.newPage();extensionUI.on('pageerror',error=>errors.push(error.message));await extensionUI.goto('chrome-extension://'+new URL(worker.url()).host+'/popup.html');
   await extensionUI.locator('#code').fill(JSON.stringify({site,code:'isolated-pool'}));await extensionUI.locator('#pair').click();await extensionUI.locator('#badge').getByText('正在领取').waitFor();
   const engineCode=await ui.evaluate(async()=>(await window.canvasHelper.state()).chromeConnectionCode);
   await extensionUI.locator('#engine-code').fill(engineCode);await extensionUI.locator('#engine-connect').click();await until(async()=>(await extensionUI.locator('#status').innerText()).includes('本地会话')||(await extensionUI.locator('#status').innerText()).includes('独立 Chrome')||!!await extensionUI.locator('#error').innerText(),45000);assert.equal(await extensionUI.locator('#error').innerText(),'');
   await extensionUI.locator('#engine-capacity').fill('2');await extensionUI.locator('#engine-apply').click();await until(async()=>(await extensionUI.locator('#task').innerText()).includes('/2'));
  }
  for(let i=0;i<6;i++){const withReferences=fullReferences?i<2:i===0;jobs.set('cv_pool_'+i,{id:'cv_pool_'+i,attempt:1,title:'隔离任务 '+i,prompt:withReferences?(fullReferences?referenceFiles.map((_,index)=>'{{ref:'+(index+1)+'}}').join(' '):'video {{ref 1}} image {{ref 2}}'):'isolated '+i,params:{mode:withReferences?'omni':'text',durationSec:15,aspectRatio:'16:9'},...(withReferences?{references:referenceFiles.map(f=>f.reference)}:{}),phase:'queued'});}
  started=true;
  observer=setInterval(()=>{void application.evaluate(({BrowserWindow},snapshot)=>{
   const state=globalThis.__profilePoolFixture;
   for(const [workspace,record]of Object.entries(state.workspaces)){
    const job=snapshot.jobs.find(j=>j.workspace===workspace);
    if(record.submitted&&job&&(state.submits>=6||state.submits>=4&&job.sessionId===snapshot.first))record.node.asset.status=2;
   }
   return {submits:state.submits,blocked:state.blocked};
  },{jobs:[...jobs.values()].map(j=>({workspace:j.checkpoint?.workspaceId,sessionId:j.sessionId})),first:profiles[0]?.id}).catch(error=>errors.push(error.message));},100);
  await until(()=>uploads.length===6||errors.length>0,120000);assert.deepEqual(errors,[]);assert.equal(uploads.length,6);
  await until(()=>profiles.length===3&&profiles.every(p=>p.closed),60000);
  const state=await application.evaluate(()=>({creates:globalThis.__profilePoolFixture.creates,submits:globalThis.__profilePoolFixture.submits,blocked:globalThis.__profilePoolFixture.blocked,registrations:globalThis.__profilePoolFixture.registrations.length,nativeUploads:globalThis.__profilePoolFixture.nativeUploads.length,peakUploads:globalThis.__profilePoolFixture.peakUploads}));
  const expected=fullReferences?22:2;
  assert.equal(state.creates,6);assert.equal(state.submits,6);assert.equal(state.registrations,expected);assert.equal(state.nativeUploads,expected);assert.deepEqual(state.blocked,[]);assert.equal(referenceReads,expected);assert.equal(rotatedWhileOtherGenerating,true);
  if(fullReferences){assert.ok(state.peakUploads>1&&state.peakUploads<=11);for(const job of [...jobs.values()].slice(0,2))assert.deepEqual(job.checkpoint.references.map(value=>[value.assetId,value.sha256,value.referenceIndex,value.phase]),referenceFiles.map(({reference:ref})=>[ref.assetId,ref.sha256,ref.referenceIndex,'registered']));}
  assert.equal(new Set([...jobs.values()].map(j=>j.checkpoint.workspaceId)).size,6);assert.equal(new Set([...jobs.values()].map(j=>j.checkpoint.requestId)).size,6);
  assert.ok(profiles.every(p=>p.attempts===2));
  await ui.screenshot({path:path.join(directory,'desktop.png'),mask:[ui.locator('#chrome-connection-code')]});if(extensionUI)await extensionUI.screenshot({path:path.join(directory,'extension.png')});
  await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='画布协议辅助程序').setSize(440,900));
  assert.equal(await ui.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await ui.screenshot({path:path.join(directory,'desktop-narrow.png'),mask:[ui.locator('#chrome-connection-code')]});
  const report={runtime,passed:true,profiles:3,submits:6,uploads:6,referenceReads,peakReferenceUploads:state.peakUploads,fullReferences,rotationWhileOtherGenerating:true,allProfilesCleared:true,realGeneration:false,productionBusinessRequests:0,directory};await fs.writeFile(path.join(directory,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }catch(error){
  const diagnostics={reason:error.message,errors,profiles:profiles.map(p=>({id:p.id,attempts:p.attempts,closed:p.closed})),uploads};
  if(extensionUI)diagnostics.extension=await extensionUI.evaluate(()=>Object.fromEntries(['status','error','task','badge'].map(id=>[id,document.getElementById(id)?.textContent]))).catch(()=>null);
  if(application)diagnostics.runtime=await application.evaluate(()=>({blocked:globalThis.__profilePoolFixture.blocked,localRequests:globalThis.__profilePoolFixture.localRequests,submits:globalThis.__profilePoolFixture.submits})).catch(()=>null);
  await fs.writeFile(path.join(directory,'failure.json'),JSON.stringify(diagnostics,null,2));console.log(JSON.stringify({diagnostics:directory}));throw error;
 }finally{
  clearInterval(observer);if(context)await context.close();
  if(application){await application.evaluate(async(_electron,ids)=>{for(const driver of globalThis.__profilePoolFixture.chromeDrivers)for(const id of ids)await driver.close(id).catch(()=>{});},profiles.map(p=>p.id)).catch(()=>{});await application.close();}
  await new Promise(resolve=>server.close(resolve));
 }
}
(async()=>{const selected=process.argv.find(v=>v.startsWith('--runtime='))?.slice(10);for(const runtime of selected?[selected]:['electron','chrome'])await run(runtime);})().catch(error=>{console.error(error);process.exitCode=1;});

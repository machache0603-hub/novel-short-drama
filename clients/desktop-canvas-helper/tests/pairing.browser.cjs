'use strict';
// Browser plugin not available. Existing Playwright drives an isolated real
// Electron app against a loopback server; no production pairing or generation.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {createHash}=require('node:crypto');
const repo=path.resolve(__dirname,'../../..');
const {_electron}=require(require.resolve('playwright',{paths:[path.join(repo,'services/doubao-host')]}));
const {Store,writeJson}=require('../app/storage.cjs');
const {LocalProfiles}=require('../app/local-profiles.cjs');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

(async()=>{
 const index=process.argv.indexOf('--electron'),executablePath=index>=0?process.argv[index+1]:require('electron');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-pairing-ui-')),profile=path.join(directory,'isolated-profile');
 const calls=[],errors=[],checks=[];let app,baseUrl;
 const server=http.createServer(async(req,res)=>{
  let text='';for await(const part of req)text+=part;
  const authorization=req.headers.authorization||'',body=text?JSON.parse(text):null;
  calls.push({method:req.method,path:req.url,old:authorization==='Bearer old-fixture-token',new:authorization==='Bearer new-fixture-token'});
  let status=200,data;
  if(req.method==='POST'&&req.url==='/api/canvas-video/pair'){
   assert.equal(authorization,'');assert.equal(body.runtime,'electron');assert.equal(body.version,require('../package.json').version);
   if(body.code==='1.expired'){status=401;data={code:60015};}
   else if(body.code==='1.rejected'){status=400;data={code:60047};}
   else {assert.ok(['1.valid','1.raw'].includes(body.code));data={code:0,data:{deviceId:'new_device',token:'new-fixture-token'}};}
  }else if(req.method==='GET'&&req.url==='/api/canvas-video/profiles'){
   data=authorization==='Bearer old-fixture-token'?{code:60015}:{code:0,data:{sequence:0,sessions:[]}};if(data.code)status=401;
  }else if(req.method==='POST'&&req.url==='/api/canvas-video/profiles/acquire'){
   assert.equal(authorization,'Bearer new-fixture-token');data={code:0,data:null};
  }else {errors.push('unexpected_route:'+req.method+':'+req.url);status=404;data={code:1};}
  res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));baseUrl='http://127.0.0.1:'+server.address().port;
 const old={baseUrl,name:'旧 EXE 连接',deviceId:'old_device',token:'old-fixture-token',scheduler:{sessionId:'original_session_12345678',workerId:'original_worker_12345678',claim:'original_unknown_claim',pending:{'cv_original:1':{id:'cv_original',attempt:1,sessionId:'original_session_12345678'}}}};
 const store=new Store(path.join(profile,'executor-v1'),{isEncryptionAvailable:()=>false});await store.saveConfig(old);
 const job={id:'cv_original',attempt:1};await store.saveCheckpoint(job,{schemaVersion:1,jobId:job.id,attempt:1,stage:'workspace_ready',submission:'none',references:[{phase:'intent'}]});
 const oldPool=path.join(profile,'profile-pools/old_device'),sessionId='profile_original_12345678';
 const profiles=new LocalProfiles(path.join(oldPool,'profiles'));await profiles.create('electron',sessionId);await profiles.bind(sessionId,{id:'cv_profile',attempt:1,sessionId});
 await writeJson(path.join(oldPool,'pool.json'),{schemaVersion:1,deviceId:'old_device',sequence:1,capacity:3,sessions:{[sessionId]:{id:sessionId,closed:false}}});
 await new Store(path.join(oldPool,'executors',sessionId),{isEncryptionAvailable:()=>false}).saveConfig({...old,scheduler:{...old.scheduler,sessionId,claim:undefined,pending:{'cv_profile:1':{id:'cv_profile',attempt:1,sessionId}}}});
 const held=[path.join(store.root,'jobs/cv_original-1.json'),profiles.file(sessionId),path.join(oldPool,'pool.json'),path.join(oldPool,'executors',sessionId,'connection.json')];
 const before=new Map(await Promise.all(held.map(async file=>[file,digest(await fs.readFile(file))])));
 const start=async()=>{
  app=await _electron.launch({executablePath,args:[path.join(repo,'clients/desktop-canvas-helper'),'--data-dir='+profile],timeout:30000});
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.name));page.on('console',m=>{if(m.type()==='error')errors.push('console_error');});
  await page.locator('#version').waitFor();
  await page.waitForFunction(version=>document.getElementById('version')?.textContent==='v'+version,require('../package.json').version);
  assert.equal(await page.title(),'画布协议辅助程序');assert.equal(await page.evaluate(()=>typeof require),'undefined');assert.equal(await page.locator('h1').textContent(),'画布协议辅助程序');
  return page;
 };
 const packet=code=>JSON.stringify({site:baseUrl,code});
 try{
  let page=await start();checks.push('page identity, visible content, sandbox and real preload match the helper');
  // Let the restored old pool finish its 401 initialization attempt.
  await page.waitForTimeout(250);const originalRaw=await fs.readFile(path.join(store.root,'connection.json'));
  await page.locator('#code').fill(packet('1.expired'));await page.locator('#pair').click();
  await page.locator('#pair-error').filter({hasText:'配对码无效、已使用或已过期'}).waitFor();assert.equal(await page.locator('#code').inputValue(),packet('1.expired'));
  assert.deepEqual(await fs.readFile(path.join(store.root,'connection.json')),originalRaw);checks.push('expired code reaches server despite old unsettled connection and shows an adjacent specific error without discarding the input');
  await page.setViewportSize({width:760,height:850});await page.locator('#connection-section').screenshot({path:path.join(directory,'pair-expired-desktop.png')});
  const requests=calls.filter(x=>x.path.endsWith('/pair')).length;
  await page.locator('#code').fill(JSON.stringify({protocol:'mojian-local-chrome-v1',origin:'http://127.0.0.1:1',token:'isolated-fixture'}));await page.locator('#pair').click();
  await page.locator('#pair-error').filter({hasText:'这是 Chrome 本地引擎连接信息'}).waitFor();assert.equal(calls.filter(x=>x.path.endsWith('/pair')).length,requests);checks.push('wrong local Chrome bridge packet is rejected without a pairing request');
  await page.locator('#code').fill(packet('1.rejected'));await page.locator('#pair').click();await page.locator('#pair-error').filter({hasText:'网站未接受本次连接'}).waitFor();checks.push('website rejection is distinct from invalid code and task blocking');
  await page.locator('#code').fill(packet('1.valid'));await page.locator('#pair').click();await page.locator('#retained-connections').filter({hasText:'1 份旧连接记录'}).waitFor();
  assert.equal(await page.locator('#pair-error').isVisible(),false);assert.equal(await page.locator('#code').inputValue(),'');assert.match(await page.locator('#message').textContent(),/旧连接及其任务记录已独立保留/);
  const snapshot=await app.evaluate(async({app,safeStorage},modulePath)=>{
   const load=process.getBuiltinModule('module').createRequire(modulePath),{Store}=load(modulePath),{ConnectionHistory}=load(modulePath.replace('storage.cjs','connection-history.cjs')),path=process.getBuiltinModule('path');
   const root=app.getPath('userData'),current=await new Store(path.join(root,'executor-v1'),safeStorage).config(),history=new ConnectionHistory(path.join(root,'retained-connections-v1'),safeStorage),entries=await history.entries(),old=await entries[0].config();
   return{deviceId:current.deviceId,sessionId:current.scheduler.sessionId,pending:current.scheduler.pending,claim:current.scheduler.claim,oldDeviceId:old.deviceId,oldClaim:old.scheduler.claim,oldPending:Object.keys(old.scheduler.pending),archiveFile:path.join(entries[0].root,'connection.json')};
  },path.join(repo,'clients/desktop-canvas-helper/app/storage.cjs'));
  assert.equal(snapshot.deviceId,'new_device');assert.notEqual(snapshot.sessionId,old.scheduler.sessionId);assert.deepEqual(snapshot.pending,{});assert.equal(snapshot.claim,undefined);assert.equal(snapshot.oldDeviceId,'old_device');assert.equal(snapshot.oldClaim,'original_unknown_claim');assert.deepEqual(snapshot.oldPending,['cv_original:1']);assert.deepEqual(await fs.readFile(snapshot.archiveFile),originalRaw);
  for(const[file,sha]of before)assert.equal(digest(await fs.readFile(file)),sha);
  checks.push('new connection uses a fresh local registry while exact encrypted old credential, pending claim, legacy checkpoint and physical profile remain independently preserved');
  await page.locator('#code').fill('');await page.locator('#connection-section').screenshot({path:path.join(directory,'pair-success-desktop.png')});
  await page.setViewportSize({width:440,height:900});await page.locator('#connection-section').screenshot({path:path.join(directory,'pair-success-narrow.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);checks.push('desktop and narrow connection panels fit without horizontal overflow');
  await app.close();app=null;page=await start();await page.locator('#retained-connections').filter({hasText:'1 份旧连接记录'}).waitFor();assert.equal(await page.locator('#badge').textContent(),'已暂停领取');checks.push('real process restart restores the new connection and retained original record count without restarting old jobs');
  const pairCalls=calls.filter(x=>x.path.endsWith('/pair'));assert.equal(pairCalls.length,3);assert.ok(pairCalls.every(x=>!x.old&&!x.new));assert.equal(calls.filter(x=>/claim|events|permit|result|cleanup/.test(x.path)).length,0);assert.equal(errors.length,0);
  checks.push('no original credential is sent to pairing, no old-task claim, resubmit, receipt, cleanup or generation request and no renderer errors');
  const report={passed:checks.length,checks,directory,version:require('../package.json').version,browserPlugin:'not available',viewports:['760x850','440x900'],productionRequests:0,realGeneration:0,oldTasksResubmitted:0,errors};await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{if(app)await app.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

'use strict';
// Browser plugin not available. Use the existing Playwright Electron driver.
// All credentials, executor records, signed feed and installer bytes are local
// fixtures in a new temporary profile. The installer callback never launches.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {_electron}=require(require.resolve('playwright',{paths:[path.resolve(__dirname,'../../../services/doubao-host')]}));
async function main(){
 const root=path.resolve(__dirname,'../../..'),directory=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-lifecycle-ui-')),profile=path.join(directory,'isolated-profile');
 let application;const checks=[],errors=[];
 try{
  application=await _electron.launch({executablePath:require('electron'),args:[path.join(root,'clients/desktop-canvas-helper'),'--data-dir='+profile],timeout:30000});
  const window=await application.firstWindow();window.on('pageerror',e=>errors.push(e.name));
  await window.waitForFunction(()=>typeof window.canvasHelper==='object'&&document.getElementById('version').textContent.startsWith('v'));
  assert.equal(await window.title(),'画布协议辅助程序');assert.equal(await window.evaluate(()=>typeof require),'undefined');
  await application.evaluate(async({app,BrowserWindow,ipcMain,safeStorage,shell},{root,profile})=>{
   const ui=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/ui/index.html'));
   if(!ui||app.getPath('userData')!==profile)throw Error('isolated_profile_required');
   const require=process.getBuiltinModule('node:module').createRequire(root+'/clients/desktop-canvas-helper/app/main.cjs');
   const req=name=>require(root+'/clients/desktop-canvas-helper/app/'+name),crypto=require('node:crypto'),fs=require('node:fs/promises');
   const {Store}=req('storage.cjs'),{ConnectionHistory}=req('connection-history.cjs'),{createConnectionControl,createStopAndInstall}=req('connection-control.cjs');
   const {createUpdater,UPDATE_FEED}=req('updater.cjs'),{createUpdateBarrier}=req('update-barrier.cjs'),{preserveForUpdate}=req('update-preservation.cjs');
   const f=globalThis.__lifecycleUI={calls:[],stops:0,disconnects:0,mockInstalls:0,blockedNetwork:0,waiting:null,failStop:false,maintenanceStopped:false,
    view:{version:'0.1.16',connected:true,connectionState:'active',enabled:false,activeCount:0,name:'隔离连接验收',baseUrl:'https://fixture.invalid',automaticProfiles:true,retainedConnectionCount:1,
      profilePool:{capacity:3,profileCount:0,activeProfileCount:0,retiredCount:0},chromeConnectionCode:'隔离验收：无真实连接信息',chromePools:{connections:[],activeCount:0}}};
   const send=ui.webContents.send.bind(ui.webContents);ui.webContents.send=(channel,...args)=>channel==='canvas-helper:state'?send(channel,f.view):send(channel,...args);
   f.publish=patch=>{f.view={...f.view,...patch};send('canvas-helper:state',f.view);};
   globalThis.fetch=async()=>{f.blockedNetwork++;throw Error('isolated_network_blocked');};shell.openPath=async()=>{throw Error('real_installer_forbidden');};
   const connection={baseUrl:'https://fixture.invalid',deviceId:'original_device',token:'fixture-original-only',name:'隔离连接'},store=new Store(profile+'/executor-v1',safeStorage),history=new ConnectionHistory(profile+'/retained-connections-v1',safeStorage);
   const config={...connection,scheduler:{claim:'unknown_original_claim',pending:{'cv_original:1':{id:'cv_original',attempt:1}}}};
   await store.saveConfig(config);await store.saveCheckpoint({id:'cv_original',attempt:1},{schemaVersion:1,jobId:'cv_original',attempt:1,stage:'workspace_ready',submission:'none',references:[{phase:'intent',assetId:'original_asset',referenceIndex:0}]});
   await history.preserve(store,config);f.original=await fs.readFile(store.root+'/connection.json');
   const state=state=>({deviceId:connection.deviceId,state,pendingJobs:[],pendingJobCount:0,unsettledJobCount:1,canForget:false});
   const control=createConnectionControl(connection,{fetch:async(url,options)=>{
    if(options.headers.Authorization!=='Bearer '+connection.token)throw Error('wrong_scope');
    if(url.endsWith('/stop')){f.stops++;f.calls.push('server-stop');await new Promise(resolve=>{f.waiting=resolve;});if(f.failStop)throw Error('private_network_exception');}
    if(url.endsWith('/disconnect')){f.disconnects++;f.calls.push('disconnect');}
    return{ok:true,status:200,json:async()=>({code:0,data:state(url.endsWith('/disconnect')?'revoked':'paused')})};
   }});
   const pair=crypto.generateKeyPairSync('ed25519'),installer=Buffer.from('isolated-signed-installer-never-executed'),manifest={schemaVersion:1,version:'0.1.17',platform:'win32-x64',url:'https://aivideo.qiongzt.com/clients/updates/MojianCanvasHelper-Setup-0.1.17.exe',bytes:installer.length,sha256:crypto.createHash('sha256').update(installer).digest('hex'),publishedAt:'2026-11-15T00:00:00Z'},payload=Buffer.from(JSON.stringify(manifest)),feed=Buffer.from(JSON.stringify({payload:payload.toString('base64'),signature:crypto.sign(null,payload,pair.privateKey).toString('base64')}));
   const blocker=createUpdateBarrier({freeze:()=>f.publish({enabled:false}),activity:()=>({}),collectSources:async()=>{
    const archived=await history.sources({quiet:()=>true,client:()=>({getJob:()=>{throw Error('must_not_replay');}}),poolSources:async()=>({sources:[],issues:[]})});
    return{issues:archived.issues,sources:[{maintenanceStopped:f.maintenanceStopped,read:()=>store.config(),current:()=>store.config(),getJob:()=>{throw Error('unknown_original');}},...archived.sources]};
   }});
   const updater=createUpdater({currentVersion:'0.1.16',publicKey:pair.publicKey,cacheDirectory:profile+'/updates-v1',fetch:async url=>{const bytes=url===UPDATE_FEED?feed:installer;return{status:200,url,headers:new Headers({'content-length':String(bytes.length)}),body:new ReadableStream({start(controller){controller.enqueue(bytes);controller.close();}})};},getInstallBlocker:blocker,preserveTasks:()=>preserveForUpdate(profile),onState:update=>f.publish({update}),launchInstaller:async()=>{f.mockInstalls++;f.calls.push('mock-install');}});
   f.stopAndInstall=createStopAndInstall({freeze:()=>f.publish({enabled:false}),connections:async()=>[{connection,retained:false}],stop:()=>control.stop(),abort:async()=>f.calls.push('abort-owned-pages'),settle:async()=>f.calls.push('flush-records'),preserve:async()=>{f.calls.push('backup-readback');const saved=await preserveForUpdate(profile);await saved.verify();return saved;},archive:async()=>{f.maintenanceStopped=true;await history.sweep({quiet:()=>true,inspect:async()=>state('paused'),localSafe:async()=>false,preserveUnknown:true});f.publish({retainedConnectionCount:0,recoveryConnectionCount:1});},install:()=>updater.install()});
   for(const name of ['state','update-stop-install','disconnect'])ipcMain.removeHandler('canvas-helper:'+name);
   const local=event=>{if(event.sender!==ui.webContents||event.senderFrame?.url!==ui.webContents.getURL())throw Error('untrusted_sender');};
   ipcMain.handle('canvas-helper:state',event=>{local(event);return f.view;});
   ipcMain.handle('canvas-helper:update-stop-install',async event=>{local(event);return f.stopAndInstall();});
   ipcMain.handle('canvas-helper:disconnect',async(event,confirmed)=>{local(event);if(confirmed!==true)throw Error('confirmation_required');const result=await control.disconnect();f.publish({connected:false,enabled:false,connectionState:result.state,message:'已停止任务并解除连接，原记录保留。'});return f.view;});
   await updater.check();await updater.download();await updater.install();
   f.assertPreserved=async()=>{
    const current=await store.config();if(current.scheduler.claim!=='unknown_original_claim')throw Error('claim_changed');
    if(!(await fs.readFile(store.root+'/connection.json')).equals(f.original))throw Error('original_bytes_changed');
    const saved=await history.recoveryEntries();if(saved.length!==1||(await saved[0].config()).scheduler.claim!=='unknown_original_claim')throw Error('archive_missing');
    const cp=await store.checkpoint({id:'cv_original',attempt:1});if(cp.references[0].phase!=='intent')throw Error('checkpoint_changed');
   };
   f.publish({});
  },{root,profile});
  await window.waitForFunction(()=>document.getElementById('install-update').disabled&&!document.getElementById('stop-install-update').hidden);
  assert.equal(await window.locator('#stop-install-update').isEnabled(),true);checks.push('原claim未知时普通安装受保护，显式停止并安装可操作');
  await window.locator('#disconnect').click();assert.equal(await application.evaluate(()=>globalThis.__lifecycleUI.disconnects),0);await window.locator('#cancel-disconnect').click();assert.equal(await application.evaluate(()=>globalThis.__lifecycleUI.disconnects),0);
  await window.locator('#disconnect').click();await window.locator('#confirm-disconnect').click();await window.waitForFunction(()=>document.getElementById('badge').textContent==='已解绑');assert.equal(await window.locator('#toggle').isDisabled(),true);checks.push('解除连接须二次确认，网站回执后显示已解绑并停止领取');
  await application.evaluate(()=>globalThis.__lifecycleUI.publish({connected:true,connectionState:'active'}));
  await window.locator('#stop-install-update').click();assert.equal(await application.evaluate(()=>globalThis.__lifecycleUI.stops),0);await window.locator('#cancel-stop-install').click();assert.equal(await application.evaluate(()=>globalThis.__lifecycleUI.stops),0);
  await application.evaluate(()=>{globalThis.__lifecycleUI.failStop=true;});await window.locator('#stop-install-update').click();await window.locator('#confirm-stop-install').click();
  await window.waitForFunction(()=>document.getElementById('stop-install-update').dataset.busy==='true');await application.evaluate(()=>globalThis.__lifecycleUI.waiting());
  await window.waitForFunction(()=>document.getElementById('update-feedback').dataset.tone==='error');assert.equal(await application.evaluate(()=>globalThis.__lifecycleUI.mockInstalls),0);assert.doesNotMatch(await window.locator('#update-feedback').innerText(),/private_network_exception/);checks.push('网络失败有封闭错误反馈且不安装、不清空原claim');
  await application.evaluate(()=>{globalThis.__lifecycleUI.failStop=false;});await window.locator('#stop-install-update').click();await window.locator('#confirm-stop-install').click();await window.waitForFunction(()=>document.getElementById('confirm-stop-install').disabled);
  await application.evaluate(()=>globalThis.__lifecycleUI.publish({activeCount:0}));await window.locator('#confirm-stop-install').evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));assert.equal(await application.evaluate(()=>globalThis.__lifecycleUI.stops),2);assert.equal(await application.evaluate(()=>globalThis.__lifecycleUI.mockInstalls),0);
  for(const width of [1040,440]){await window.setViewportSize({width,height:850});await window.locator('#stop-install-confirm').scrollIntoViewIfNeeded();assert.equal(await window.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await window.screenshot({path:path.join(directory,'confirmation-'+width+'.png'),fullPage:true,animations:'disabled'});}
  await application.evaluate(()=>globalThis.__lifecycleUI.waiting());await window.waitForFunction(()=>document.getElementById('update-message').textContent.includes('已启动安装程序'));
  const result=await application.evaluate(async()=>{const f=globalThis.__lifecycleUI;await f.assertPreserved();return{stops:f.stops,disconnects:f.disconnects,mockInstalls:f.mockInstalls,calls:f.calls};});
  assert.equal(result.mockInstalls,1);assert.deepEqual(result.calls.slice(-5),['server-stop','abort-owned-pages','flush-records','backup-readback','mock-install']);assert.deepEqual(errors,[]);checks.push('同项处理中及心跳不重派；服务端停止→自有页终止→落盘→备份读回→签名校验后只模拟安装一次，旧claim/intent/凭据原字节保留');
  console.log(JSON.stringify({passed:checks.length,checks,result,artifacts:directory,viewports:[1040,440],realGeneration:0,realInstallerLaunches:0}));
 }finally{await application?.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

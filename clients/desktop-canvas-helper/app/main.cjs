'use strict';
const { app, BrowserWindow, ipcMain, session, safeStorage, shell, dialog } = require('electron');
const { createReferenceCache } = require('./reference-cache.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { Store } = require('./storage.cjs');
const { randomUUID } = require('node:crypto');
const { ConnectionHistory } = require('./connection-history.cjs');
const { replacePairing, pairingFailure } = require('./pairing.cjs');
const { createUpdateBarrier } = require('./update-barrier.cjs');
const { createUpdater } = require('./updater.cjs');
const updatePublicKey = require('./update-key.cjs');
const {ProfilePool}=require('./profile-pool.cjs');
const {createElectronProfilePages}=require('./electron-profile-pages.cjs');
const {createChromeProfilePages}=require('./chrome-profile-pages.cjs');
const {createChromeBroker}=require('./chrome-broker.cjs');
const {createConnectionControl,createStopAndInstall,createStartFence}=require('./connection-control.cjs');
const startFence=createStartFence();
function shared(name) {
  try { return require(path.join(__dirname, '../shared', name)); }
  catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; return require(path.join(__dirname, '../../../packages/canvas-protocol', name)); }
}
const { createClient } = shared('client.js');
const scheduler = shared('scheduler.js');
const transferGate = scheduler.createGate(1);
const VERSION = require('../package.json').version;
const automaticProfiles = !process.argv.includes('--single-session');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let ui, account, store, registry, runner, profilePool, chromeBroker, history, dataDirectory, referenceCache, config = {}, quitting = false, settingsInFlight = false, cacheSettingsInFlight = false;
const heldTargets = new Map();
const retainedPools = new Set();
let updater, claimInFlight = false, pairInFlight = false, updatesPaused = false, maintenanceRunning=false, checkingConnection=false;
let lastConnectionCheck=0,lastHistorySweep=0;
const maintenanceProofs=new Set();
let view = { version: VERSION, connected: false, enabled: false, message: '请连接画布，再检查网页会话；可以先使用访客会话，无需导入豆包账号或登录 Cookie。' };
view.automaticProfiles=automaticProfiles;
const uiUrl = pathToFileURL(path.join(__dirname, '../ui/index.html')).href;
function publish(value) { view = { ...view, ...value, ...(config.scheduler ? {sessionAttempts:config.scheduler.attempts||0,sessionRetired:config.scheduler.retired===true}:{}), activeCount:(runner?.active.size||0)+(profilePool?.activeCount||0)+(chromeBroker?.activeCount||0) }; if (ui && !ui.isDestroyed()) ui.webContents.send('canvas-helper:state', view); return view; }
function assertLocal(event) { if (!ui || event.sender !== ui.webContents || event.senderFrame?.url !== uiUrl) throw Error('untrusted_sender'); }
function client() { return createClient({ baseUrl: config.baseUrl, token: config.token, fetch: globalThis.fetch, version: VERSION, referencesVersion: 1, retryVersion: 1, sessionId: config.scheduler?.sessionId, workerId: config.scheduler?.workerId }); }
const control=connection=>createConnectionControl(connection,{fetch:globalThis.fetch,version:VERSION});
const proofKey=connection=>JSON.stringify([connection.baseUrl,connection.deviceId,connection.token]);
const pools=()=>[...new Set([profilePool,...retainedPools].filter(Boolean))];
function historyQuiet(device){return device!==config.deviceId&&!pairInFlight&&!settingsInFlight&&!startFence.busy&&!claimInFlight&&!runner?.claiming&&!chromeBroker?.checking&&pools().every(p=>p.connection.deviceId!==device||!p.activeCount&&!p.claiming&&!p.busy&&!p.initialization);}
async function localHistorySafe(connection){
  const catalog=await new ProfilePool({root:path.join(dataDirectory,'profile-pools',connection.deviceId),connection:{...connection,runtime:'electron'},safeStorage,scheduler,pages:{},enabled:()=>false,client:()=>({})}).updateSources({retained:true});
  if(catalog.issues.length)return false;
  if(connection.scheduler?.claim||scheduler.pendingJobs(connection).length)return false;
  for(const source of catalog.sources){const value=await source.read();if(value.scheduler?.claim||scheduler.pendingJobs(value).length)return false;}
  return true;
}
async function refreshHistory(stopped=new Map(),preserveUnknown=false){
  await history.sweep({inspect:c=>control(c).inspect(),quiet:historyQuiet,localSafe:localHistorySafe,stopped,preserveUnknown});
  publish({retainedConnectionCount:(await history.entries()).length,recoveryConnectionCount:(await history.recoveryEntries()).length});
}
async function stopLocal(){
  runner.abort();for(const item of runner.active.values())if(item.target&&!item.target.isDestroyed())await Promise.resolve(item.target.close()).catch(()=>{});
  for(const page of heldTargets.values())if(!page.isDestroyed())await Promise.resolve(page.close()).catch(()=>{});heldTargets.clear();
  for(const pool of pools())await pool.stopLocal();await chromeBroker?.stopLocal();
}
async function settleLocal(){
  const deadline=Date.now()+60000;
  while(startFence.busy||checkingConnection||history?.sweeping||claimInFlight||runner.claiming||runner.active.size||pools().some(p=>p.activeCount||p.claiming||p.busy||p.initialization)||chromeBroker?.activeCount||chromeBroker?.claiming||chromeBroker?.checking){
    if(Date.now()>=deadline)throw Error('task_active');await delay(100);
  }
  await registry.change(()=>{});for(const pool of pools())await pool.flush();await chromeBroker?.flush();
}
async function ownedConnections(){
  await startFence.settle();
  const rows=[];if(config.token)rows.push({connection:config,retained:false});
  for(const saved of [...await history.entries(),...await history.recoveryEntries()]){const connection=await saved.config();if(connection.token&&connection.deviceId)rows.push({connection,retained:true});}
  for(const pool of pools())rows.push({connection:pool.connection,retained:pool!==profilePool});
  for(const connection of chromeBroker?.connections||[])rows.push({connection,retained:false});
  return rows;
}
async function inspectConnection(){
  if(checkingConnection||!config.token||pairInFlight||updatesPaused||maintenanceRunning||startFence.busy)return;
  checkingConnection=true;lastConnectionCheck=Date.now();const original=config;
  try{
    const status=await control(original).inspect();if(config.deviceId!==original.deviceId||config.token!==original.token||updatesPaused||maintenanceRunning)return;
    const revoked=status.state==='revoked';
    if(revoked){runner.abort();for(const item of runner.active.values())if(item.target&&!item.target.isDestroyed())await Promise.resolve(item.target.close()).catch(()=>{});await profilePool?.stopLocal();maintenanceProofs.add(proofKey(original));}
    if(config.connectionState!==status.state)await registry.change(value=>{value.connectionState=status.state;});
    publish({connected:!revoked,connectionState:status.state,...(status.state!=='active'?{enabled:false}:{}),...(revoked?{message:'网站已解除此连接；已停止领取，原任务与会话保留。'}:status.state==='paused'?{message:'此连接已暂停。点击开始领取只接收新任务，不会恢复已停止任务。'}:{})});
  }catch(error){
    if(config.deviceId!==original.deviceId||config.token!==original.token)return;
    if(error?.code==='connection_expired'){runner.abort();for(const item of runner.active.values())if(item.target&&!item.target.isDestroyed())await Promise.resolve(item.target.close()).catch(()=>{});await profilePool?.stopLocal();publish({connected:false,enabled:false,connectionState:'expired',message:'此连接已失效或已被网站解除，请重新配对；原任务记录保留。'});}
  }finally{checkingConnection=false;}
}

async function createAccount(show = false, url = 'https://www.doubao.com/chat/', loadTimeout = 0) {
  const window = new BrowserWindow({ width: 1200, height: 820, show, title: '豆包 · 画布协议专用会话', webPreferences: { session: session.fromPartition('persist:canvas-protocol-v1'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    const url = new URL(target);
    if (url.protocol !== 'https:' || !(url.hostname === 'doubao.com' || url.hostname.endsWith('.doubao.com'))) event.preventDefault();
  });
  let timer;
  try {
    const loading = window.loadURL(url);
    await (loadTimeout ? Promise.race([loading, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('progress_unavailable')), loadTimeout); })]) : loading);
  } catch (error) { if (!window.isDestroyed()) window.close(); throw error; }
  finally { clearTimeout(timer); }
  return window;
}
async function openAccount(show = false) {
  const first = runner?.active.values().next().value;
  const pending = scheduler.pendingJobs(config)[0];
  const checkpoint = first?.checkpoint || (pending ? await store.checkpoint(pending).catch(() => null) : null);
  const conversation = /^[\w-]{1,128}$/.test(checkpoint?.conversationId || '') ? checkpoint.conversationId : '';
  const url = 'https://www.doubao.com/chat/' + conversation;
  if (account && !account.isDestroyed() && account.webContents.getURL() === url) { if (show) { account.show(); account.focus(); } return account; }
  // Inspect in a separate page; never navigate or close a pending writer.
  account = await createAccount(show, url);
  account.on('closed', () => { account = null; });
  return account;
}

let cacheViewRefreshing = false, cacheViewDirty = false;
async function refreshReferenceCacheView() {
  if (!referenceCache) return;
  cacheViewDirty = true;
  if (cacheViewRefreshing) return;
  cacheViewRefreshing = true;
  try {
    do {
      cacheViewDirty = false;
      const value = await referenceCache.state();
      if (!cacheViewDirty) { view.referenceCache = value; publish({}); }
    } while (cacheViewDirty);
  } catch {} finally { cacheViewRefreshing = false; }
}

async function run(job, active) {
  return require('./executor.cjs').executeTask({ job, active, api:client(), sessionId:config.scheduler?.sessionId, registry, store, heldTargets, createAccount, publish, transferGate, referenceCache });
}

function makePool(connection,root,enabled,onState){
  return new ProfilePool({root,connection,safeStorage,scheduler,
    control,startFence,
    client:value=>createClient({baseUrl:value.baseUrl,token:value.token,fetch:globalThis.fetch,version:connection.runtime==='chrome'?connection.clientVersion||VERSION:VERSION,referencesVersion:1,retryVersion:1,sessionId:value.scheduler?.sessionId,workerId:value.scheduler?.workerId}),
    run:input=>require('./executor.cjs').executeTask({...input,publish,transferGate,referenceCache}),
    pages:profiles=>connection.runtime==='chrome'?createChromeProfilePages({app,profiles}):createElectronProfilePages({app,BrowserWindow,session,profiles}),
    enabled:()=>enabled()&&!updatesPaused&&!pairInFlight&&!quitting,onState,
  });
}
function archivedSources(){
  const api=connection=>createClient({baseUrl:connection.baseUrl,token:connection.token,fetch:globalThis.fetch,version:VERSION,referencesVersion:1,retryVersion:1,sessionId:connection.scheduler?.sessionId,workerId:connection.scheduler?.workerId});
  return history.sources({client:api,quiet:historyQuiet,poolSources:connection=>new ProfilePool({
    root:path.join(dataDirectory,'profile-pools',connection.deviceId),connection:{...connection,runtime:'electron'},
    safeStorage,scheduler,pages:{},enabled:()=>false,client:api,
  }).updateSources({retained:true})});
}
function ensureProfilePool(){
  if(!config.token||profilePool?.connection.deviceId===config.deviceId)return;
  if(profilePool?.unsettled)throw Error('profile_tasks_unsettled');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(config.deviceId||''))throw Error('profile_identity_conflict');
  profilePool=makePool({...config,runtime:'electron'},path.join(dataDirectory,'profile-pools',config.deviceId),()=>view.enabled&&!pairInFlight&&!updatesPaused,summary=>publish({profilePool:summary,...(['revoked','expired'].includes(summary.connectionState)?{connected:false,enabled:false,connectionState:summary.connectionState,message:'网站连接已解除或失效；已停止领取并保留原任务。'}:{})}));
}

async function loop() {
  while (!quitting) {
    if(Date.now()-lastConnectionCheck>=12000)await inspectConnection();
    if (config.token && view.connected && view.enabled && !pairInFlight && !updatesPaused) {
      try {
        try { claimInFlight = true; await runner.tick(); }
        finally { claimInFlight = false; }
      }
      catch { publish({ message: '连接暂不可用，保留会话与任务，正在等待网络恢复。' }); }
    }
    if(automaticProfiles&&config.token&&view.connected&&!pairInFlight&&!updatesPaused){
      try{ensureProfilePool();await profilePool.tick();}
      catch{publish({message:'独立会话暂未就绪，已保留原配置与任务，正在等待核对或连接恢复。'});}
    }
    if(history&&!updatesPaused&&!pairInFlight&&!maintenanceRunning&&Date.now()-lastHistorySweep>=60000){lastHistorySweep=Date.now();await refreshHistory().catch(()=>{});}
    await delay(3000);
  }
}

async function start() {
  app.setName('MojianCanvasHelper');
  const dataArg = process.argv.find(value => value.startsWith('--data-dir=')) || process.argv.find(value => value.startsWith('--smoke-data='));
  const directory = dataArg ? path.resolve(dataArg.slice(dataArg.indexOf('=') + 1)) : path.join(app.getPath('appData'), 'MojianCanvasHelper');
  dataDirectory=directory;
  require('node:fs').mkdirSync(directory, { recursive: true });
  app.setPath('userData', directory);
  app.setPath('sessionData', directory);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  await app.whenReady();
  app.on('second-instance', () => { if (ui) { ui.show(); ui.focus(); } });
  // 参考图缓存目录不在更新备份范围内（只备份任务记录），默认放在本机数据目录，可在界面改到其他磁盘。
  referenceCache = createReferenceCache({ settingsFile: path.join(directory, 'reference-cache-settings.json'), defaultDirectory: path.join(directory, 'reference-cache-v1'), onChange: () => refreshReferenceCacheView() });
  await referenceCache.load();
  refreshReferenceCacheView();
  store = new Store(path.join(app.getPath('userData'), 'executor-v1'), safeStorage);
  history = new ConnectionHistory(path.join(directory,'retained-connections-v1'),safeStorage);
  config = await store.config();
  registry = scheduler.createRegistry({ read: () => store.config(), write: async value => { await store.saveConfig(value); config = value; } });
  await registry.initialize();
  runner = scheduler.createRunner({ registry, claim: intent => client().claimNext({...intent,...(automaticProfiles?{recoverOnly:true,recoverJobIds:scheduler.pendingJobs(config).map(job=>job.id)}:{})}), run,
    reconcile: () => scheduler.reconcileJobs({ connection:config,active:runner.active,registry,getJob:job=>client().getJob(job.id,job.attempt),cleanup:async job=>{
      const held=heldTargets.get(scheduler.key(job));
      if(held&&!held.isDestroyed())held.close();
      heldTargets.delete(scheduler.key(job));
      await store.clearMedia(job);
    } }),
    enabled: () => !!config.token && view.connected && view.enabled && !pairInFlight && !updatesPaused && (!automaticProfiles||scheduler.pendingJobs(config).length>0||!!config.scheduler?.claim),
    onState: state => publish({ activeCount: state.activeCount, ...(state.session ? { sessionAttempts: state.session.attempts, sessionRetired: state.session.retired === true } : {}) }),
  });
  const installBlocker = createUpdateBarrier({
    freeze: () => { startFence.freeze();updatesPaused = true; publish({ enabled: false, message: '已暂停领取，正在核对是否可以安装更新。' }); },
    activity: () => ({ active:runner.active.size>0||!!profilePool?.activeCount||!!chromeBroker?.activeCount||[...retainedPools].some(p=>p.activeCount>0),claimInFlight:claimInFlight||runner.claiming||!!profilePool?.claiming||!!chromeBroker?.claiming||[...retainedPools].some(p=>p.claiming),pairInFlight,maintenanceInFlight:startFence.busy||checkingConnection||history?.sweeping||settingsInFlight||!!profilePool?.busy||!!profilePool?.initialization||!!chromeBroker?.checking||[...retainedPools].some(p=>p.busy||p.initialization),jobs:[...[...runner.active.values()].map(state=>({jobId:state.job.id,attempt:state.job.attempt,title:state.job.title,runtime:'electron',connectionName:config.name})),...(profilePool?.updateJobs||[]),...(chromeBroker?.updateJobs||[])] }),
    readConnection: () => store.config(), currentConnection: () => config,
    getJob: (id, attempt) => client().getJob(id, attempt),
    collectSources:async()=>{
      if(automaticProfiles&&config.token)ensureProfilePool();
      const stopped=maintenanceProofs.has(proofKey(config));
      const parts=await Promise.all([profilePool?profilePool.updateSources({retained:stopped}):{sources:[],issues:[]},chromeBroker?chromeBroker.updateSources({maintenanceProofs}):{sources:[],issues:[]},archivedSources()]);
      if(stopped){parts[0].sources=parts[0].sources.map(source=>({...source,maintenanceStopped:true}));parts[0].issues=parts[0].issues.map(issue=>({...issue,preservationSafe:true}));}
      return{sources:[{runtime:'electron',maintenanceStopped:stopped,connectionName:config.name||'',read:()=>store.config(),current:()=>config,readCheckpoint:job=>store.checkpoint(job),getJob:(id,attempt)=>client().getJob(id,attempt)},...parts.flatMap(p=>p.sources)],issues:parts.flatMap(p=>p.issues)};
    },
  });
  updater = createUpdater({ currentVersion: VERSION, publicKey: updatePublicKey, cacheDirectory: path.join(directory, 'updates-v1'), fetch: (...args) => globalThis.fetch(...args), getInstallBlocker: installBlocker,
    preserveTasks: () => require('./update-preservation.cjs').preserveForUpdate(directory),
    onState: update => publish({ update }),
    launchInstaller: async file => {
      // Use the Windows shell just like double-clicking the verified installer.
      // Redirecting an NSIS GUI process to Node NUL handles is not reliable.
      const error = await shell.openPath(file);
      if (error) throw Error('installer_launch_failed');
      quitting = true; app.quit();
    },
  });
  view.update = updater.state;
  const stopAndInstall=createStopAndInstall({
    freeze:()=>{startFence.freeze();updatesPaused=true;publish({enabled:false,message:'正在停止本机全部关联任务以安装更新；原记录会保留。'});},
    connections:ownedConnections,stop:connection=>control(connection).stop(),abort:stopLocal,settle:settleLocal,
    preserve:()=>require('./update-preservation.cjs').preserveForUpdate(directory),
    archive:async rows=>{
      const stopped=new Map();for(const row of rows){maintenanceProofs.add(proofKey(row.connection));stopped.set(row.connection.baseUrl+':'+row.connection.deviceId,row.result);}
      await refreshHistory(stopped,true);
    },
    install:()=>updater.install(),notify:message=>publish({message}),
  });
  if(!process.argv.includes('--smoke')){
    try{chromeBroker=await createChromeBroker({root:path.join(directory,'chrome-broker-v1'),safeStorage,makePool,onState:summary=>publish({chromePools:summary}),version:VERSION,paused:()=>updatesPaused||pairInFlight||quitting});view.chromeConnectionCode=chromeBroker.connectionCode;}
    catch{view.chromeBrokerUnavailable=true;}
  }
  ui = new BrowserWindow({ width: 1040, height: 850, minWidth: 440, minHeight: 620, show: !process.argv.includes('--smoke'), title: '画布协议辅助程序', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', event => event.preventDefault());
  ui.on('closed', () => { ui = null; if (!quitting) app.quit(); });
  ipcMain.handle('canvas-helper:state', event => { assertLocal(event); return view; });
  const cacheSetting = async (event, operation) => {
    assertLocal(event);
    if (cacheSettingsInFlight) throw Error('reference_cache_busy');
    cacheSettingsInFlight = true;
    try { const value = await operation(); view.referenceCache = value; publish({}); return value; }
    finally { cacheSettingsInFlight = false; }
  };
  ipcMain.handle('canvas-helper:reference-cache-enabled', (event, enabled) => cacheSetting(event, () => referenceCache.configure({ enabled: enabled === true })));
  ipcMain.handle('canvas-helper:reference-cache-reuse', (event, enabled) => cacheSetting(event, () => referenceCache.configure({ reuseUploads: enabled === true })));
  ipcMain.handle('canvas-helper:reference-cache-limit', (event, gigabytes) => cacheSetting(event, () => {
    if (!Number.isSafeInteger(gigabytes) || gigabytes < 1 || gigabytes > 200) throw Error('invalid_reference_cache_limit');
    return referenceCache.configure({ maxBytes: gigabytes * 1024 * 1024 * 1024 });
  }));
  ipcMain.handle('canvas-helper:reference-cache-clear', event => cacheSetting(event, () => referenceCache.clear()));
  ipcMain.handle('canvas-helper:reference-cache-default', event => cacheSetting(event, () => referenceCache.configure({ directory: '' })));
  ipcMain.handle('canvas-helper:reference-cache-choose', event => cacheSetting(event, async () => {
    // 目录只能由用户在系统对话框里选择，网页内容不能传入任意路径。
    const picked = await dialog.showOpenDialog(ui, { title: '选择参考图缓存位置', properties: ['openDirectory', 'createDirectory'] });
    if (picked.canceled || !picked.filePaths?.[0]) return referenceCache.state();
    return referenceCache.configure({ directory: path.join(picked.filePaths[0], 'MojianReferenceCache') });
  }));
  ipcMain.handle('canvas-helper:pair', async (event, input) => {
    assertLocal(event); if (pairInFlight) return pairingFailure(Error('pairing_in_flight'));
    pairInFlight = true;
    try {
    await replacePairing({input,
      activity:()=>({active:runner.active.size>0||!!profilePool?.activeCount||!!chromeBroker?.activeCount,claimInFlight:claimInFlight||runner.claiming||!!profilePool?.claiming||!!chromeBroker?.claiming,maintenanceInFlight:startFence.busy||checkingConnection||history.sweeping||settingsInFlight||!!profilePool?.busy||!!profilePool?.initialization||!!chromeBroker?.checking,updating:maintenanceRunning||['installing','inspecting'].includes(updater.state.phase)}),
      current:()=>config,
      pair:({baseUrl,name,code})=>createClient({baseUrl,fetch:globalThis.fetch}).pair({code,name,runtime:'electron',version:VERSION}),
      preserve:original=>history.preserve(store,original),
      replace:async({baseUrl,name,token,deviceId})=>registry.change(current=>{for(const key of Object.keys(current))delete current[key];Object.assign(current,{baseUrl,name,token,deviceId,scheduler:{sessionId:randomUUID(),workerId:randomUUID(),pending:{}}});}),
    });
    if(profilePool)retainedPools.add(profilePool);profilePool=null;
    updatesPaused = false;lastConnectionCheck=0;
    let retainedConnectionCount;try{retainedConnectionCount=(await history.entries()).length;}catch{}
    return {ok:true,state:publish({connected:true,connectionState:'active',enabled:true,baseUrl:config.baseUrl,name:config.name,profilePool:null,taskTitle:undefined,retainedConnectionCount,message:retainedConnectionCount?'已连接。旧连接及其任务记录已独立保留，未向新连接重新提交旧任务。':'已连接。可以从网站画布发送任务；仅在服务端明确要求时处理登录或验证。'})};
    } catch(error) { return pairingFailure(error);
    } finally { pairInFlight = false; }
  });
  ipcMain.handle('canvas-helper:enabled', async(event, enabled) => {
    assertLocal(event);if(pairInFlight||maintenanceRunning||startFence.busy||['installing','inspecting'].includes(updater.state.phase))throw Error('update_installing');
    const original=config;
    return startFence.run(async assertCurrent=>{
      if(enabled===true){
        const status=await control(original).start();assertCurrent();
        if(config.deviceId!==original.deviceId||config.token!==original.token)throw Error('connection_unknown');
        if(status.state!=='active')throw Error('connection_expired');
        await registry.change(value=>{value.connectionState='active';});assertCurrent();
        if(config.deviceId!==original.deviceId||config.token!==original.token)throw Error('connection_unknown');
        maintenanceProofs.delete(proofKey(config));if(profilePool){profilePool.connectionState='active';profilePool.checkedConnectionAt=Date.now();}updatesPaused=false;
      }
      return publish({connected:!!config.token&&!['revoked','expired'].includes(config.connectionState),connectionState:enabled?'active':view.connectionState,enabled:!!config.token&&enabled===true,message:enabled?'等待网页画布的新任务；已停止的旧任务不会自动恢复。':'已暂停领取；当前任务继续核对。'});
    });
  });
  ipcMain.handle('canvas-helper:profile-capacity',async(event,value)=>{assertLocal(event);if(pairInFlight||updatesPaused||settingsInFlight||maintenanceRunning)throw Error('update_installing');settingsInFlight=true;try{ensureProfilePool();if(!profilePool)throw Error('not_connected');await profilePool.setCapacity(value);return publish({});}finally{settingsInFlight=false;}});
  for (const action of ['check', 'download', 'install', 'recheck']) ipcMain.handle('canvas-helper:update-' + action, event => { assertLocal(event);if(maintenanceRunning)throw Error('update_installing');return updater[action](); });
  ipcMain.handle('canvas-helper:update-stop-install',async event=>{
    assertLocal(event);if(maintenanceRunning||pairInFlight||updater.state.phase!=='ready')throw Error('update_installing');maintenanceRunning=true;
    try{return await stopAndInstall();}finally{maintenanceRunning=false;}
  });
  ipcMain.handle('canvas-helper:disconnect',async(event,confirmed)=>{
    assertLocal(event);if(confirmed!==true||maintenanceRunning||pairInFlight||['installing','inspecting'].includes(updater.state.phase))throw Error('update_installing');
    maintenanceRunning=true;const paused=updatesPaused;startFence.freeze();updatesPaused=true;publish({enabled:false,message:'正在停止当前连接任务并与网站解除连接…'});
    try{
      await startFence.settle();
      const result=await control(config).disconnect();if(result.state!=='revoked')throw Error('connection_unavailable');
      runner.abort();for(const item of runner.active.values())if(item.target&&!item.target.isDestroyed())await Promise.resolve(item.target.close()).catch(()=>{});await profilePool?.stopLocal();
      if(profilePool)profilePool.connectionState='revoked';await registry.change(value=>{value.connectionState='revoked';});maintenanceProofs.add(proofKey(config));
      return publish({connected:false,enabled:false,connectionState:'revoked',message:'已停止当前连接任务并与网站解除连接；原会话与未知记录保留。'});
    }finally{maintenanceRunning=false;updatesPaused=paused;}
  });
  ipcMain.handle('canvas-helper:open',async event=>{
    assertLocal(event);
    if(automaticProfiles){
      ensureProfilePool();
      if(profilePool){try{await profilePool.inspect();return true;}catch(error){if(error.message!=='profile_not_found')throw error;}}
      publish({message:'有待执行任务时会自动创建独立会话；目前没有需要检查的配置。'});return false;
    }
    await openAccount(true);return true;
  });
  ipcMain.handle('canvas-helper:open-original',event=>{assertLocal(event);return openAccount(true).then(()=>true);});
  await ui.loadURL(uiUrl);
  let retainedConnectionCount;try{retainedConnectionCount=(await history.entries()).length;}catch{}
  publish({ connected: !!config.token&&!['revoked','expired'].includes(config.connectionState),connectionState:config.connectionState,enabled: false, baseUrl: config.baseUrl, name: config.name, retainedConnectionCount,recoveryConnectionCount:(await history.recoveryEntries()).length, message: config.token ? '已恢复连接信息。点击开始领取；原待核对任务需要在网页继续。' : view.message });
  if (process.argv.includes('--smoke')) {
    const result = await ui.webContents.executeJavaScript('({title:document.title,node:typeof require,bridge:typeof window.canvasHelper,sections:document.querySelectorAll("section").length})');
    const fileArg = process.argv.find(value => value.startsWith('--smoke-report='));
    if (fileArg) await fs.writeFile(fileArg.slice('--smoke-report='.length), JSON.stringify(result));
    const imageArg = process.argv.find(value => value.startsWith('--smoke-image='));
    if (imageArg) await fs.writeFile(imageArg.slice('--smoke-image='.length), (await ui.webContents.capturePage()).toPNG());
    quitting = true; app.quit(); return;
  }
  void loop();
}
app.on('before-quit', () => { quitting = true; runner?.abort();profilePool?.abort();void chromeBroker?.close(); });
app.on('window-all-closed', () => app.quit());
start().catch(() => { console.error('canvas_helper_start_failed'); app.exit(1); });

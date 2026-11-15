'use strict';
const { app, BrowserWindow, ipcMain, session, safeStorage, shell } = require('electron');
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
let ui, account, store, registry, runner, profilePool, chromeBroker, history, dataDirectory, config = {}, quitting = false, settingsInFlight = false;
const heldTargets = new Map();
const retainedPools = new Set();
let updater, claimInFlight = false, pairInFlight = false, updatesPaused = false;
let view = { version: VERSION, connected: false, enabled: false, message: '请连接画布，再检查网页会话；可以先使用访客会话，无需导入豆包账号或登录 Cookie。' };
view.automaticProfiles=automaticProfiles;
const uiUrl = pathToFileURL(path.join(__dirname, '../ui/index.html')).href;
function publish(value) { view = { ...view, ...value, ...(config.scheduler ? {sessionAttempts:config.scheduler.attempts||0,sessionRetired:config.scheduler.retired===true}:{}), activeCount:(runner?.active.size||0)+(profilePool?.activeCount||0)+(chromeBroker?.activeCount||0) }; if (ui && !ui.isDestroyed()) ui.webContents.send('canvas-helper:state', view); return view; }
function assertLocal(event) { if (!ui || event.sender !== ui.webContents || event.senderFrame?.url !== uiUrl) throw Error('untrusted_sender'); }
function client() { return createClient({ baseUrl: config.baseUrl, token: config.token, fetch: globalThis.fetch, version: VERSION, referencesVersion: 1, retryVersion: 1, sessionId: config.scheduler?.sessionId, workerId: config.scheduler?.workerId }); }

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

async function run(job, active) {
  return require('./executor.cjs').executeTask({ job, active, api:client(), sessionId:config.scheduler?.sessionId, registry, store, heldTargets, createAccount, publish, transferGate });
}

function makePool(connection,root,enabled,onState){
  return new ProfilePool({root,connection,safeStorage,scheduler,
    client:value=>createClient({baseUrl:value.baseUrl,token:value.token,fetch:globalThis.fetch,version:connection.runtime==='chrome'?connection.clientVersion||VERSION:VERSION,referencesVersion:1,retryVersion:1,sessionId:value.scheduler?.sessionId,workerId:value.scheduler?.workerId}),
    run:input=>require('./executor.cjs').executeTask({...input,publish,transferGate}),
    pages:profiles=>connection.runtime==='chrome'?createChromeProfilePages({app,profiles}):createElectronProfilePages({app,BrowserWindow,session,profiles}),
    enabled:()=>enabled()&&!updatesPaused&&!pairInFlight&&!quitting,onState,
  });
}
function archivedSources(){
  const api=connection=>createClient({baseUrl:connection.baseUrl,token:connection.token,fetch:globalThis.fetch,version:VERSION,referencesVersion:1,retryVersion:1,sessionId:connection.scheduler?.sessionId,workerId:connection.scheduler?.workerId});
  return history.sources({client:api,poolSources:connection=>new ProfilePool({
    root:path.join(dataDirectory,'profile-pools',connection.deviceId),connection:{...connection,runtime:'electron'},
    safeStorage,scheduler,pages:{},enabled:()=>false,client:api,
  }).updateSources({retained:true})});
}
function ensureProfilePool(){
  if(!config.token||profilePool?.connection.deviceId===config.deviceId)return;
  if(profilePool?.unsettled)throw Error('profile_tasks_unsettled');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(config.deviceId||''))throw Error('profile_identity_conflict');
  profilePool=makePool({...config,runtime:'electron'},path.join(dataDirectory,'profile-pools',config.deviceId),()=>view.enabled&&!pairInFlight&&!updatesPaused,summary=>publish({profilePool:summary}));
}

async function loop() {
  while (!quitting) {
    if (config.token && view.enabled && !pairInFlight && !updatesPaused) {
      try {
        try { claimInFlight = true; await runner.tick(); }
        finally { claimInFlight = false; }
      }
      catch { publish({ message: '连接暂不可用，保留会话与任务，正在等待网络恢复。' }); }
    }
    if(automaticProfiles&&config.token&&!pairInFlight&&!updatesPaused){
      try{ensureProfilePool();await profilePool.tick();}
      catch{publish({message:'独立会话暂未就绪，已保留原配置与任务，正在等待核对或连接恢复。'});}
    }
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
    enabled: () => !!config.token && view.enabled && !pairInFlight && !updatesPaused && (!automaticProfiles||scheduler.pendingJobs(config).length>0||!!config.scheduler?.claim),
    onState: state => publish({ activeCount: state.activeCount, ...(state.session ? { sessionAttempts: state.session.attempts, sessionRetired: state.session.retired === true } : {}) }),
  });
  const installBlocker = createUpdateBarrier({
    freeze: () => { updatesPaused = true; publish({ enabled: false, message: '已暂停领取，正在核对是否可以安装更新。' }); },
    activity: () => ({ active:runner.active.size>0||!!profilePool?.activeCount||!!chromeBroker?.activeCount||[...retainedPools].some(p=>p.activeCount>0),claimInFlight:claimInFlight||runner.claiming||!!profilePool?.claiming||!!chromeBroker?.claiming||[...retainedPools].some(p=>p.claiming),pairInFlight,maintenanceInFlight:settingsInFlight||!!profilePool?.busy||!!profilePool?.initialization||!!chromeBroker?.checking||[...retainedPools].some(p=>p.busy||p.initialization),jobs:[...[...runner.active.values()].map(state=>({jobId:state.job.id,attempt:state.job.attempt,title:state.job.title,runtime:'electron',connectionName:config.name})),...(profilePool?.updateJobs||[]),...(chromeBroker?.updateJobs||[])] }),
    readConnection: () => store.config(), currentConnection: () => config,
    getJob: (id, attempt) => client().getJob(id, attempt),
    collectSources:async()=>{
      if(automaticProfiles&&config.token)ensureProfilePool();
      const parts=await Promise.all([profilePool?profilePool.updateSources():{sources:[],issues:[]},chromeBroker?chromeBroker.updateSources():{sources:[],issues:[]},archivedSources()]);
      return{sources:[{runtime:'electron',connectionName:config.name||'',read:()=>store.config(),current:()=>config,readCheckpoint:job=>store.checkpoint(job),getJob:(id,attempt)=>client().getJob(id,attempt)},...parts.flatMap(p=>p.sources)],issues:parts.flatMap(p=>p.issues)};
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
  if(!process.argv.includes('--smoke')){
    try{chromeBroker=await createChromeBroker({root:path.join(directory,'chrome-broker-v1'),safeStorage,makePool,onState:summary=>publish({chromePools:summary}),version:VERSION,paused:()=>updatesPaused||pairInFlight||quitting});view.chromeConnectionCode=chromeBroker.connectionCode;}
    catch{view.chromeBrokerUnavailable=true;}
  }
  ui = new BrowserWindow({ width: 1040, height: 850, minWidth: 440, minHeight: 620, show: !process.argv.includes('--smoke'), title: '画布协议辅助程序', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', event => event.preventDefault());
  ui.on('closed', () => { ui = null; if (!quitting) app.quit(); });
  ipcMain.handle('canvas-helper:state', event => { assertLocal(event); return view; });
  ipcMain.handle('canvas-helper:pair', async (event, input) => {
    assertLocal(event); if (pairInFlight) return pairingFailure(Error('pairing_in_flight'));
    pairInFlight = true;
    try {
    await replacePairing({input,
      activity:()=>({active:runner.active.size>0||!!profilePool?.activeCount||!!chromeBroker?.activeCount,claimInFlight:claimInFlight||runner.claiming||!!profilePool?.claiming||!!chromeBroker?.claiming,maintenanceInFlight:settingsInFlight||!!profilePool?.busy||!!profilePool?.initialization||!!chromeBroker?.checking,updating:['installing','inspecting'].includes(updater.state.phase)}),
      current:()=>config,
      pair:({baseUrl,name,code})=>createClient({baseUrl,fetch:globalThis.fetch}).pair({code,name,runtime:'electron',version:VERSION}),
      preserve:original=>history.preserve(store,original),
      replace:async({baseUrl,name,token,deviceId})=>registry.change(current=>{for(const key of Object.keys(current))delete current[key];Object.assign(current,{baseUrl,name,token,deviceId,scheduler:{sessionId:randomUUID(),workerId:randomUUID(),pending:{}}});}),
    });
    if(profilePool)retainedPools.add(profilePool);profilePool=null;
    updatesPaused = false;
    let retainedConnectionCount;try{retainedConnectionCount=(await history.entries()).length;}catch{}
    return {ok:true,state:publish({connected:true,enabled:true,baseUrl:config.baseUrl,name:config.name,profilePool:null,taskTitle:undefined,retainedConnectionCount,message:retainedConnectionCount?'已连接。旧连接及其任务记录已独立保留，未向新连接重新提交旧任务。':'已连接。可以从网站画布发送任务；仅在服务端明确要求时处理登录或验证。'})};
    } catch(error) { return pairingFailure(error);
    } finally { pairInFlight = false; }
  });
  ipcMain.handle('canvas-helper:enabled', (event, enabled) => { assertLocal(event); if (pairInFlight||['installing','inspecting'].includes(updater.state.phase)) throw Error('update_installing'); if (enabled === true) updatesPaused = false; return publish({ enabled: !!config.token && enabled === true, message: enabled ? '等待网页画布的新任务' : '已暂停领取；当前任务继续核对。' }); });
  ipcMain.handle('canvas-helper:profile-capacity',async(event,value)=>{assertLocal(event);if(pairInFlight||updatesPaused||settingsInFlight)throw Error('update_installing');settingsInFlight=true;try{ensureProfilePool();if(!profilePool)throw Error('not_connected');await profilePool.setCapacity(value);return publish({});}finally{settingsInFlight=false;}});
  for (const action of ['check', 'download', 'install', 'recheck']) ipcMain.handle('canvas-helper:update-' + action, event => { assertLocal(event); return updater[action](); });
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
  publish({ connected: !!config.token, enabled: false, baseUrl: config.baseUrl, name: config.name, retainedConnectionCount, message: config.token ? '已恢复连接信息。点击开始领取；原待核对任务需要在网页继续。' : view.message });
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

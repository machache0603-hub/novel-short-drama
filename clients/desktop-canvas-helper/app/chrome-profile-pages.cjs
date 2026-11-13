'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {applyProfileFingerprint}=require('./profile-fingerprint/index.cjs');
const {readJson,writeJson}=require('./storage.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

class CDP extends EventEmitter{
 constructor(socket){super();this.socket=socket;this.serial=0;this.pending=new Map();
  socket.addEventListener('message',event=>{
   let message;try{message=JSON.parse(event.data);}catch{return;}
   const pending=this.pending.get(message.id);
   if(pending){clearTimeout(pending.timer);this.pending.delete(message.id);message.error?pending.reject(Error('profile_protocol_unavailable')):pending.resolve(message.result||{});}
   else if(message.method)this.emit('message',message);
  });
  socket.addEventListener('close',()=>{for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error('profile_browser_disconnected'));}this.pending.clear();this.emit('closed');});
 }
 call(method,params={},sessionId){
  const id=++this.serial;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('profile_protocol_timeout'));},30000);
   this.pending.set(id,{resolve,reject,timer});
   try{this.socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));}
   catch{clearTimeout(timer);this.pending.delete(id);reject(Error('profile_browser_disconnected'));}
  });
 }
 close(){this.socket.close();}
 static async connect(url){
  const parsed=new URL(url);if(parsed.protocol!=='ws:'||parsed.hostname!=='127.0.0.1'||!/^\/devtools\/browser\/[\w-]+$/.test(parsed.pathname))throw Error('profile_identity_conflict');
  const socket=new WebSocket(url);
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{socket.close();reject(Error('profile_browser_timeout'));},10000);socket.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});socket.addEventListener('error',()=>{clearTimeout(timer);reject(Error('profile_browser_unavailable'));},{once:true});});
  return new CDP(socket);
 }
}

function processAlive(pid){if(!Number.isSafeInteger(pid)||pid<1)return false;try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw Error('profile_process_unavailable');}}
async function chromeExecutable(supplied){
 const candidates=supplied?[supplied]:[process.env.PROGRAMFILES&&path.join(process.env.PROGRAMFILES,'Google/Chrome/Application/chrome.exe'),process.env['PROGRAMFILES(X86)']&&path.join(process.env['PROGRAMFILES(X86)'],'Google/Chrome/Application/chrome.exe'),process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Google/Chrome/Application/chrome.exe')].filter(Boolean);
 for(const file of candidates){try{const item=await fs.stat(file);if(item.isFile())return path.resolve(file);}catch{}}
 throw Error('chrome_not_installed');
}

function createChromeProfilePages({app,profiles,executable,headless=false,allowTestOrigin}){
 const browsers=new Map(),starting=new Map(),cleared=new Set();
 const permitted=url=>{const u=new URL(url);return u.href==='about:blank'||u.protocol==='https:'&&(u.hostname==='doubao.com'||u.hostname.endsWith('.doubao.com'))||!!allowTestOrigin&&u.origin===allowTestOrigin;};
 async function endpoint(directory){
  const file=path.join(directory,'DevToolsActivePort'),item=await fs.lstat(file);
  if(!item.isFile()||item.isSymbolicLink())throw Error('profile_identity_conflict');
  const [port,route]=(await fs.readFile(file,'utf8')).trim().split(/\r?\n/);
  if(!/^\d{4,5}$/.test(port)||Number(port)>65535||!/^\/devtools\/browser\/[\w-]+$/.test(route||''))throw Error('profile_browser_unavailable');
  return 'ws://127.0.0.1:'+port+route;
 }
 async function ownedDirectory(id,create){
  const directory=profiles.browserDirectory(id),base=path.dirname(directory);
  if(create)await fs.mkdir(directory,{recursive:true,mode:0o700});
  const actualRoot=await fs.realpath(profiles.root),actualBase=await fs.realpath(base),actual=await fs.realpath(directory),item=await fs.lstat(directory),baseItem=await fs.lstat(base);
  if(baseItem.isSymbolicLink()||path.dirname(actualBase)!==actualRoot||path.basename(actualBase)!=='browsers'||item.isSymbolicLink()||path.dirname(actual)!==actualBase||path.basename(actual)!==id||path.resolve(directory)!==path.join(path.resolve(base),id))throw Error('profile_identity_conflict');
  return actual;
 }
 async function attach(directory,owner){
  const cdp=await CDP.connect(await endpoint(directory));
  try{
   const command=await cdp.call('Browser.getBrowserCommandLine');
   const argument=command.arguments?.find(v=>v.startsWith('--user-data-dir='));
   if(!argument||path.resolve(argument.slice('--user-data-dir='.length))!==directory||!processAlive(owner.pid))throw Error('profile_identity_conflict');
   const version=await cdp.call('Browser.getVersion');
   return {cdp,owner,directory,version,pages:new Set()};
  }catch(error){cdp.close();throw error;}
 }
 async function ensure(profile){
  if(browsers.has(profile.id))return browsers.get(profile.id);
  if(starting.has(profile.id))return starting.get(profile.id);
  const operation=(async()=>{
   const directory=await ownedDirectory(profile.id,true),ownerFile=path.join(path.dirname(directory),profile.id+'.owner.json');
   const previous=await readJson(ownerFile);
   let browser;
   if(previous&&processAlive(previous.pid)){
    if(previous.directory!==directory)throw Error('profile_identity_conflict');
    browser=await attach(directory,previous);
   }else{
    await fs.rm(path.join(directory,'DevToolsActivePort'),{force:true});
    const binary=await chromeExecutable(executable);
    const args=['--user-data-dir='+directory,'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--enable-automation','--no-first-run','--no-default-browser-check','--no-startup-window','--disable-background-timer-throttling'];
    if(headless)args.push('--headless=new');
    const child=spawn(binary,args,{stdio:'ignore',windowsHide:true});
    let spawnError=false;child.once('error',()=>{spawnError=true;});
    const owner={pid:child.pid,directory};
    if(!Number.isSafeInteger(owner.pid))throw Error('profile_browser_unavailable');
    await writeJson(ownerFile,owner);
    for(let i=0;i<100;i++){
     if(spawnError||child.exitCode!=null)throw Error('profile_browser_unavailable');
     try{browser=await attach(directory,owner);break;}catch(error){if(error.message==='profile_identity_conflict')throw error;}
     await pause(100);
    }
    if(!browser)throw Error('profile_browser_timeout');
   }
   browser.cdp.once('closed',()=>{browsers.delete(profile.id);for(const page of browser.pages)page.destroyed=true;});
   browsers.set(profile.id,browser);return browser;
  })();
  starting.set(profile.id,operation);
  try{return await operation;}finally{starting.delete(profile.id);}
 }
 return {
  async open(profile,show=false,url='https://www.doubao.com/chat/',timeout=0){
   if(!permitted(url)||profile.cleared||profile.cleaning||cleared.has(profile.id))throw Error('profile_identity_conflict');
   const browser=await ensure(profile),cdp=browser.cdp;
   if(cleared.has(profile.id))throw Error('profile_identity_conflict');
   const {targetId}=await cdp.call('Target.createTarget',{url:'about:blank',newWindow:true,background:!show});
   const {sessionId}=await cdp.call('Target.attachToTarget',{targetId,flatten:true});
   const debuggerApi=new EventEmitter(),childSessions=new Set();
   debuggerApi.isAttached=()=>true;debuggerApi.attach=()=>{};
   debuggerApi.sendCommand=(method,params,id)=>cdp.call(method,params,id||sessionId);
   const events=message=>{
    if(message.sessionId!==sessionId&&!childSessions.has(message.sessionId))return;
    if(message.method==='Target.attachedToTarget')childSessions.add(message.params.sessionId);
    debuggerApi.emit('message',{},message.method,message.params,message.sessionId);
    if(message.method==='Target.detachedFromTarget')childSessions.delete(message.params.sessionId);
   };
   cdp.on('message',events);
   const page={destroyed:false,isDestroyed(){return this.destroyed;},
    async close(){if(this.destroyed)return;this.destroyed=true;cdp.removeListener('message',events);debuggerApi.emit('detach');browser.pages.delete(this);await cdp.call('Target.closeTarget',{targetId});},
    async show(){await cdp.call('Target.activateTarget',{targetId});const {windowId}=await cdp.call('Browser.getWindowForTarget',{targetId});await cdp.call('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});},focus(){return this.show();},
    webContents:{debugger:debuggerApi,setUserAgent(){},session:{fetch:(...args)=>fetch(...args)},
     async executeJavaScript(expression){
      if(page.destroyed)throw Error('profile_browser_disconnected');
      const reply=await cdp.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);
      if(reply.exceptionDetails)throw Error('profile_page_unavailable');return reply.result?.value;
     },
    },
   };
   browser.pages.add(page);
   try{
    await cdp.call('Page.enable',{},sessionId);
    const environment={userAgent:browser.version.userAgent,nativeUserAgent:browser.version.userAgent,locale:app.getLocale(),languages:app.getPreferredSystemLanguages(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,platform:process.platform==='win32'?'Win32':process.platform};
    await applyProfileFingerprint(page.webContents,profile,environment);
    if(!headless&&!show){const {windowId}=await cdp.call('Browser.getWindowForTarget',{targetId});await cdp.call('Browser.setWindowBounds',{windowId,bounds:{windowState:'minimized'}});}
    await cdp.call('Page.navigate',{url},sessionId);
    const deadline=Date.now()+(timeout||30000);
    for(;;){const ready=await page.webContents.executeJavaScript('({url:location.href,state:document.readyState})');if(ready.url!=='about:blank'&&(ready.state==='complete'||ready.state==='interactive'))break;if(Date.now()>deadline)throw Error('profile_page_timeout');await pause(100);}
    return page;
   }catch(error){await page.close().catch(()=>{});throw error;}
  },
  async close(id){
   if(starting.has(id))await starting.get(id).catch(()=>{});
   let browser=browsers.get(id);
   if(!browser){
    const directory=profiles.browserDirectory(id),owner=await readJson(path.join(path.dirname(directory),id+'.owner.json'));
    if(!owner||!processAlive(owner.pid))return;
    await ownedDirectory(id,false);browser=await attach(directory,owner);
   }
   await browser.cdp.call('Browser.close').catch(()=>{});
   for(let i=0;i<100&&processAlive(browser.owner.pid);i++)await pause(100);
   if(processAlive(browser.owner.pid))throw Error('profile_close_unknown');
   browser.cdp.close();browsers.delete(id);
  },
  async clear(profile){
   cleared.add(profile.id);
   const directory=profiles.browserDirectory(profile.id),ownerFile=path.join(path.dirname(directory),profile.id+'.owner.json'),owner=await readJson(ownerFile);
   if(browsers.has(profile.id)||owner&&processAlive(owner.pid))throw Error('profile_active');
   try{await ownedDirectory(profile.id,false);}catch(error){if(error.code==='ENOENT')return;throw error;}
   // 仅删除经 realpath 核对、进程已退出的本软件独立目录。
   await fs.rm(directory,{recursive:true,force:true});await fs.rm(ownerFile,{force:true});
  },
 };
}

module.exports={createChromeProfilePages,CDP,chromeExecutable};

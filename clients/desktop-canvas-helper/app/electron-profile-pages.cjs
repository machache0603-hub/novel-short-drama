'use strict';
const {applyProfileFingerprint}=require('./profile-fingerprint/index.cjs');

function createElectronProfilePages({app,BrowserWindow,session,profiles,allowTestOrigin}){
 const windows=new Map(),cleared=new Set();
 const environment=ses=>({userAgent:ses.getUserAgent(),nativeUserAgent:ses.getUserAgent(),locale:app.getLocale(),languages:app.getPreferredSystemLanguages(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,platform:process.platform==='win32'?'Win32':process.platform});
 return {
  async open(profile,show=false,url='https://www.doubao.com/chat/',timeout=0){
   if(profile.cleared||profile.cleaning||cleared.has(profile.id))throw Error('profile_identity_conflict');
   const requested=new URL(url);
   if(!(requested.protocol==='https:'&&(requested.hostname==='doubao.com'||requested.hostname.endsWith('.doubao.com')))&&!(allowTestOrigin&&requested.origin===allowTestOrigin))throw Error('profile_identity_conflict');
   const ses=session.fromPartition(profiles.partition(profile.id));
   const window=new BrowserWindow({width:1200,height:820,show,title:'画布 · 独立本地会话',webPreferences:{session:ses,contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false}});
   const set=windows.get(profile.id)||new Set();set.add(window);windows.set(profile.id,set);
   window.once('closed',()=>{set.delete(window);if(!set.size)windows.delete(profile.id);});
   window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   window.webContents.on('will-navigate',(event,target)=>{try{const u=new URL(target);if(u.protocol!=='https:'||!(u.hostname==='doubao.com'||u.hostname.endsWith('.doubao.com')))event.preventDefault();}catch{event.preventDefault();}});
   ses.setPermissionCheckHandler((_contents,permission)=>permission!=='geolocation');
   ses.setPermissionRequestHandler((_contents,permission,callback)=>callback(permission!=='geolocation'));
   let timer;
   try{
    await window.loadURL('about:blank');
    await applyProfileFingerprint(window.webContents,profile,environment(ses));
    const loading=window.loadURL(url);
    await(timeout?Promise.race([loading,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('profile_page_timeout')),timeout);})]):loading);
    return window;
   }catch(error){if(!window.isDestroyed())window.close();throw error;}
   finally{clearTimeout(timer);}
  },
  async close(id){
   await Promise.all([...(windows.get(id)||[])].map(window=>new Promise((resolve,reject)=>{
    if(window.isDestroyed()){resolve();return;}
    const timer=setTimeout(()=>reject(Error('profile_close_unknown')),5000);
    window.once('closed',()=>{clearTimeout(timer);resolve();});window.close();
   })));
   windows.delete(id);
  },
  async clear(profile){
   cleared.add(profile.id);
   if(windows.get(profile.id)?.size)throw Error('profile_active');
   const ses=session.fromPartition(profiles.partition(profile.id));
   await ses.clearCache();await ses.clearStorageData();await ses.clearAuthCache();
   await ses.flushStorageData();await ses.cookies.flushStore();await ses.closeAllConnections();
  },
 };
}
module.exports={createElectronProfilePages};

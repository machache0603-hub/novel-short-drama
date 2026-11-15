'use strict';
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes,timingSafeEqual}=require('node:crypto');
const {Store,validateBaseUrl}=require('./storage.cjs');
const deviceId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const extensionId=value=>typeof value==='string'&&/^[a-p]{32}$/.test(value);

async function createChromeBroker({root,safeStorage,makePool,onState=()=>{},version,paused=()=>false}){
 const secretStore=new Store(path.join(root,'identity'),safeStorage);
 let identity=await secretStore.config();
 if(!identity.token){identity={token:randomBytes(32).toString('base64url')};await secretStore.saveConfig(identity);}
 const connections=new Map();
 const sameToken=token=>typeof token==='string'&&/^[-_A-Za-z0-9]{43}$/.test(token)&&token.length===identity.token.length&&timingSafeEqual(Buffer.from(token),Buffer.from(identity.token));
 const snapshot=entry=>({deviceId:entry.config.deviceId,name:entry.config.name,enabled:entry.enabled,...(entry.summary||{}),activeCount:entry.pool.activeCount,unconfirmed:entry.pool.unsettled||entry.pool.busy});
 const report=()=>onState({connections:[...connections.values()].map(snapshot),activeCount:[...connections.values()].reduce((n,e)=>n+e.pool.activeCount,0)});
 async function load(config,store){
  const entry={config,store,enabled:false,summary:{}};
  entry.pool=makePool(config,path.join(root,'pools',config.deviceId),()=>entry.enabled,summary=>{entry.summary=summary;if(['revoked','expired'].includes(summary.connectionState))entry.enabled=false;report();});
  connections.set(config.deviceId,entry);return entry;
 }
 const directory=path.join(root,'connections');await fs.mkdir(directory,{recursive:true,mode:0o700});
 for(const name of await fs.readdir(directory)){
  if(!deviceId(name))continue;
  const store=new Store(path.join(directory,name),safeStorage),config=await store.config();
  if(config.token&&config.deviceId===name&&config.runtime==='chrome')await load(config,store);
 }
 let server,mutations=0;
 const port=identity.port||0;
 server=http.createServer(async(req,res)=>{
  const reply=(status,value)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(value));};
  let mutating=false;
  try{
   const expected='127.0.0.1:'+server.address().port;
   if(req.headers.host!==expected)return reply(403,{ok:false});
   const declared=req.headers['x-canvas-extension-id'];
   const origin=req.headers.origin|| (extensionId(declared)?'chrome-extension://'+declared:'');
   if(!/^chrome-extension:\/\/[a-p]{32}$/.test(origin)||declared&&origin!=='chrome-extension://'+declared)return reply(403,{ok:false});
   res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
   if(req.method==='OPTIONS'){
    const requested=String(req.headers['access-control-request-headers']||'').toLowerCase().split(',').map(v=>v.trim()).filter(Boolean);
    if(!['GET','POST'].includes(req.headers['access-control-request-method'])||requested.some(v=>!['authorization','content-type','x-canvas-extension-id'].includes(v)))return reply(403,{ok:false});
    res.setHeader('Access-Control-Allow-Methods','GET, POST');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, X-Canvas-Extension-ID');
    if(req.headers['access-control-request-private-network']==='true')res.setHeader('Access-Control-Allow-Private-Network','true');
    res.statusCode=204;res.end();return;
   }
   if(!sameToken(String(req.headers.authorization||'').replace(/^Bearer /,'')))return reply(401,{ok:false});
   const url=new URL(req.url,'http://'+expected);
   if(req.method==='GET'&&url.pathname==='/state'){
    const entry=connections.get(url.searchParams.get('deviceId'));if(entry&&entry.config.extensionId!==origin.slice('chrome-extension://'.length))return reply(403,{ok:false});return reply(200,{ok:true,value:entry?snapshot(entry):null});
   }
   if(req.method!=='POST'||!['/connect','/settings','/open'].includes(url.pathname))return reply(404,{ok:false});
   if(paused())return reply(409,{ok:false});
   mutating=true;mutations++;
   const parts=[];let bytes=0;
   for await(const chunk of req){bytes+=chunk.length;if(bytes>16384)return reply(413,{ok:false});parts.push(chunk);}
   let body;try{body=JSON.parse(Buffer.concat(parts).toString());}catch{return reply(400,{ok:false});}
   if(!body||typeof body!=='object'||!deviceId(body.deviceId))return reply(400,{ok:false});
   let entry=connections.get(body.deviceId);
   if(entry&&entry.config.extensionId!==origin.slice('chrome-extension://'.length))return reply(403,{ok:false});
   if(url.pathname==='/connect'){
    if(typeof body.token!=='string'||body.token.length<16||body.token.length>4096||typeof body.name!=='string'||!body.name.trim()||!/^\d+\.\d+\.\d+$/.test(body.clientVersion||''))return reply(400,{ok:false});
    const config={baseUrl:validateBaseUrl(body.baseUrl),token:body.token,deviceId:body.deviceId,name:body.name.trim().slice(0,40),runtime:'chrome',extensionId:origin.slice('chrome-extension://'.length),clientVersion:body.clientVersion};
    if(entry&&(entry.config.baseUrl!==config.baseUrl||entry.config.token!==config.token)&&entry.pool.unsettled)return reply(409,{ok:false});
    if(!entry||entry.config.baseUrl!==config.baseUrl||entry.config.token!==config.token){
     if(connections.size>=8&&!entry)return reply(409,{ok:false});
     const store=new Store(path.join(directory,config.deviceId),safeStorage);
     const candidate=makePool(config,path.join(root,'pools',config.deviceId),()=>false,()=>{});
     await candidate.initialize();
     await store.saveConfig(config);entry=await load(config,store);
    }
    else if(entry.config.clientVersion!==config.clientVersion){Object.assign(entry.config,config);await entry.store.saveConfig(entry.config);}
    return reply(200,{ok:true,value:snapshot(entry)});
   }
   if(!entry)return reply(404,{ok:false});
   if(url.pathname==='/settings'){
    if(body.capacity!==undefined)await entry.pool.setCapacity(body.capacity);
    if(typeof body.enabled==='boolean'){if(body.enabled===true&&typeof entry.pool.startConnection==='function')await entry.pool.startConnection();entry.enabled=body.enabled;}
    report();return reply(200,{ok:true,value:snapshot(entry)});
   }
   await entry.pool.inspect(body.sessionId);return reply(200,{ok:true,value:true});
  }catch{return reply(409,{ok:false});}
  finally{if(mutating)mutations--;}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 identity.port=server.address().port;await secretStore.saveConfig(identity);
 const tick=async()=>{if(paused())return;for(const entry of connections.values()){if(paused())break;try{await entry.pool.tick();}catch{entry.summary={...entry.summary,reason:'profile_waiting'};}}report();};
 const timer=setInterval(()=>{void tick();},2500);timer.unref();
 return {
  get connectionCode(){return JSON.stringify({protocol:'mojian-local-chrome-v1',origin:'http://127.0.0.1:'+identity.port,token:identity.token,version});},
  get activeCount(){return [...connections.values()].reduce((n,e)=>n+e.pool.activeCount,0);},
  get unsettled(){return [...connections.values()].some(e=>e.pool.unsettled||e.pool.busy);},
  get claiming(){return [...connections.values()].some(e=>e.pool.claiming);},
  get updateJobs(){return [...connections.values()].flatMap(e=>e.pool.updateJobs||[]);},
  get checking(){return mutations>0||[...connections.values()].some(e=>e.pool.busy||e.pool.initialization);},
  get connections(){return [...connections.values()].map(e=>e.config);},
  async stopLocal(){for(const e of connections.values()){e.enabled=false;await e.pool.stopLocal();}report();},
  async flush(){for(const e of connections.values())await e.pool.flush();},
  async updateSources({maintenanceProofs=new Set()}={}){
   const entries=[...connections.values()],parts=await Promise.all(entries.map(async e=>{
    const stopped=maintenanceProofs.has(JSON.stringify([e.config.baseUrl,e.config.deviceId,e.config.token]));
    const part=await e.pool.updateSources({retained:stopped});
    if(stopped){part.sources=part.sources.map(s=>({...s,maintenanceStopped:true}));part.issues=part.issues.map(i=>({...i,preservationSafe:true}));}
    return part;
   }));
   if(entries.length!==connections.size||entries.some(e=>connections.get(e.config.deviceId)!==e))throw Error('connection_unknown');
   return{sources:parts.flatMap(p=>p.sources),issues:parts.flatMap(p=>p.issues)};
  },
  async close(){clearInterval(timer);for(const e of connections.values()){e.enabled=false;e.pool.abort();}await new Promise(resolve=>server.close(resolve));},
 };
}
module.exports={createChromeBroker};

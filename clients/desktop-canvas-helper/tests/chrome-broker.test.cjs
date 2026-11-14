'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createChromeBroker}=require('../app/chrome-broker.cjs');
test('本机桥接拒绝网页、错误凭据与跨扩展访问，只提供封闭操作且不回显令牌',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-broker-'));
 const operations=[];let paused=false;
 const broker=await createChromeBroker({root,safeStorage:{isEncryptionAvailable:()=>false},version:'0.1.6',paused:()=>paused,makePool:(connection,_root,enabled)=>({
  unsettled:true,busy:false,claiming:false,activeCount:0,initialize:async()=>{},tick:async()=>{},abort(){},inspect:async()=>operations.push('open'),setCapacity:async value=>{if(!Number.isInteger(value)||value<1||value>16)throw Error('invalid');operations.push('capacity');},get enabled(){return enabled();},updateSources:async()=>({sources:[],issues:[{code:'state_unknown',runtime:'chrome',connectionName:connection.name}]}),
 })});
 t.after(async()=>{await broker.close();await fs.rm(root,{recursive:true,force:true});});
 const code=JSON.parse(broker.connectionCode),a='a'.repeat(32),b='b'.repeat(32);
 const request=(pathname,{origin='chrome-extension://'+a,token=code.token,body,method=body?'POST':'GET',headers={}}={})=>fetch(code.origin+pathname,{method,headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json','X-Canvas-Extension-ID':origin.startsWith('chrome-extension:')?origin.slice(19):a,...headers},body:body?JSON.stringify(body):undefined,redirect:'error'});
 assert.equal((await request('/state',{origin:'https://untrusted.invalid'})).status,403);
 assert.equal((await request('/state',{token:'bad'})).status,401);
 const connection={deviceId:'device_fixture',name:'fixture',baseUrl:'https://canvas.example',token:'cv.fixture-connection-token',clientVersion:'0.1.5'};
 const paired=await request('/connect',{body:connection});assert.equal(paired.status,200);
 const view=await paired.json();assert.equal(view.value.deviceId,connection.deviceId);assert.equal(JSON.stringify(view).includes(connection.token),false);assert.equal(JSON.stringify(view).includes(code.token),false);
 assert.equal((await request('/state?deviceId=device_fixture',{origin:'chrome-extension://'+b})).status,403);
 assert.equal((await request('/settings',{body:{deviceId:'device_fixture',capacity:40}})).status,409);
 assert.equal((await request('/execute-script',{body:{deviceId:'device_fixture',command:'arbitrary'}})).status,404);assert.equal(operations.length,0);
 assert.equal((await request('/settings',{body:{deviceId:'device_fixture',capacity:2,enabled:true}})).status,200);assert.deepEqual(operations,['capacity']);
 assert.equal(broker.unsettled,true);assert.equal(broker.claiming,false);assert.equal(broker.checking,false);
 assert.equal((await broker.updateSources()).issues[0].runtime,'chrome');
 paused=true;assert.equal((await request('/settings',{body:{deviceId:'device_fixture',capacity:3,enabled:true}})).status,409);
 assert.equal((await request('/connect',{body:{...connection,deviceId:'other_device'}})).status,409);assert.equal((await request('/state?deviceId=device_fixture')).status,200);assert.deepEqual(operations,['capacity']);
 const preflight=await fetch(code.origin+'/connect',{method:'OPTIONS',headers:{Origin:'chrome-extension://'+a,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization, content-type, x-canvas-extension-id'}});assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-credentials'),null);
});

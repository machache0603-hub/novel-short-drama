'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),crypto=require('node:crypto');
const {pageReference,installUploadDiagnostics}=require('./references.js');

test('MAIN 多个 requestId 同时上传，超时和具体句柄取消互不影响',{timeout:3000},async()=>{
  const timers=[],hooks=new Map(),cancelled=[];let uploads=0;
  const controller=new AbortController(),state={id:'cv_multi',attempt:1,route:'/chat/',controller};
  const service={getUploader(){const instance={tasks:{},taskList:{},cancel:key=>cancelled.push(key)};return{
    getInstance:()=>instance,
    upload(file,callback){const key='handle-'+(++uploads);instance.tasks[key]={status:1,options:{file},task:{tasks:[]},currentTask:0};instance.taskList[key]=[{index:0}];hooks.set(key,callback);return Promise.resolve(key);},
  };}};
  const runtime=()=>({a:()=>service});runtime.m={fixture:function(){'serviceContainer';'resourceStore';'chat-ioc-manager: cannot bind empty service';}};
  const window={__mojianCanvasProtocolV1:state,webpackChunkfixture:{push:value=>value[2](runtime)}};
  const context=vm.createContext({window,location:{origin:'https://www.doubao.com',pathname:'/chat/'},File,crypto:crypto.webcrypto,Uint8Array,Object,Reflect,Number,String,Math,Promise,Error,atob,
    createImageBitmap:async()=>({width:16,height:16,close(){}}),setTimeout:callback=>{const value={callback};timers.push(value);return value;},clearTimeout:value=>{value.cleared=true;}});
  vm.runInContext('('+installUploadDiagnostics.toString()+')(true)',context);
  const invoke=vm.runInContext('('+pageReference.toString()+')',context);
  const data=[0,1].map(index=>Buffer.from([137,80,78,71,13,10,26,10,index]));
  const refs=data.map((bytes,index)=>({assetId:'asset-'+index,referenceIndex:index,kind:'image',name:'同名.png',mime:'image/png',size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')}));
  const call=(index,action,extra={})=>invoke(action,{id:state.id,attempt:1,requestId:'request-'+index,reference:refs[index],...extra});
  await Promise.all(refs.map(async(_,index)=>{assert.equal((await call(index,'begin')).phase,'receiving');await call(index,'append',{offset:0,data:data[index].toString('base64')});assert.equal((await call(index,'prepare')).phase,'prepared');}));
  assert.equal((await call(0,'dispatch')).phase,'uploading');assert.equal((await call(1,'dispatch')).phase,'uploading');assert.equal(uploads,2);
  timers[0].callback();assert.equal((await call(0,'wait')).diagnostic.uploadState,'upload_timeout');
  assert.deepEqual(cancelled,['handle-1']);assert.equal((await call(1,'inspect')).phase,'uploading');
  hooks.get('handle-2').complete({uploadResult:{ImageUri:'tos-fixture/second',ImageWidth:16,ImageHeight:16}});
  const result=await call(1,'wait');assert.equal(result.phase,'uploaded');assert.equal(result.receipt.assetId,refs[1].assetId);assert.equal(result.receipt.referenceIndex,1);assert.equal(result.receipt.sha256,refs[1].sha256);
  assert.equal((await call(0,'inspect')).phase,'unknown');assert.equal(uploads,2);assert.equal(timers[1].cleared,true);
});

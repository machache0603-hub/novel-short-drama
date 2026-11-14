'use strict';
// Tiny, locally encoded PNG/MP4 fixtures; this module never contacts Doubao.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const {deflateSync}=require('node:zlib');
function png(index){
  const crc=bytes=>{let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=value>>>1^(value&1?0xedb88320:0);}return(value^0xffffffff)>>>0;};
  const chunk=(name,bytes)=>{const type=Buffer.from(name),out=Buffer.alloc(bytes.length+12);out.writeUInt32BE(bytes.length);type.copy(out,4);bytes.copy(out,8);out.writeUInt32BE(crc(Buffer.concat([type,bytes])),out.length-4);return out;};
  const header=Buffer.alloc(13);header.writeUInt32BE(16);header.writeUInt32BE(16,4);header[8]=8;header[9]=2;
  const pixels=Buffer.alloc(16*(16*3+1));for(let row=0;row<16;row++)for(let col=0;col<16;col++){const offset=row*49+1+col*3;pixels[offset]=(index*23+col*7)%256;pixels[offset+1]=(row*13+index*11)%256;pixels[offset+2]=(index*41+row+col)%256;}
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
async function references({jpeg=false,full=false}={}) {
  if(full){
    const files=[await fs.readFile(path.join(__dirname,'fixtures/reference.mp4')),...Array.from({length:10},(_,index)=>png(index))];
    return files.map((bytes,index)=>({bytes,reference:{assetId:'fixture-'+index,kind:index===0?'video':'image',name:index===0?'reference.mp4':'同名.png',mime:index===0?'video/mp4':'image/png',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),md5:createHash('md5').update(bytes).digest('hex'),width:16,height:16,referenceIndex:index}}));
  }
  const refs = [];
  // Video first deliberately detects accidental image-first reordering.
  for (const [kind, name, mime] of [['video','reference.mp4','video/mp4'],['image','reference.png',jpeg?'image/jpeg':'image/png']]) {
    const bytes = await fs.readFile(path.join(__dirname, 'fixtures', jpeg&&kind==='image'?'reference.jpg':name));
    refs.push({ bytes, reference: { assetId: 'fixture-' + kind, kind, name, mime, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('hex'), width: 16, height: 16, referenceIndex: refs.length } });
  }
  return refs;
}
function pageScript(fullReferences) {
  return `window.__fixtureSdkMode='normal';window.__fixtureSpecs=${JSON.stringify(fullReferences||null)};window.__fixtureInvocation=0;
    const uploadService={getUploader(kind){let original;const instance={tasks:{},taskList:{},cancel(){}};return {getInstance(){return instance},pause(key){if(key!==original.handle)throw Error('wrong original handle');instance.tasks[key].status=3;},resume(key){
      if(key!==original.handle)throw Error('wrong original handle');
      instance.tasks[key].status=1;
      void fetch('/fixture/native-resume?kind='+kind,{method:'POST'}).then(()=>original.complete());
    },upload(file,callbacks){
      const invocation=window.__fixtureInvocation++;let spec;
      const unknown=window.__fixtureSdkMode==='unknown',recoverable=window.__fixtureSdkMode==='recoverable',handle=recoverable?'original-'+kind:kind==='video'?37:{opaqueTask:37};
      instance.tasks[handle]={status:1,options:{file},task:{tasks:[]},currentTask:1};instance.taskList[handle]=[{index:0},{index:1}];
      const complete=()=>{callbacks.complete({uploadResult:kind==='image'?{ImageUri:spec?'tos-fixture/reference-'+spec.referenceIndex+'.png':'tos-fixture/reference.png',ImageWidth:16,ImageHeight:16}:{Vid:'vfixturevideo',VideoMeta:{Width:16,Height:16,Duration:1,Format:'mp4',Codec:'h264'}}});delete instance.tasks[handle];delete instance.taskList[handle];};
      original={handle,complete};
      const finished=(async()=>{
        if(window.__fixtureSpecs){const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(value=>value.toString(16).padStart(2,'0')).join('');spec=window.__fixtureSpecs.find(value=>value.sha256===sha);if(!spec)throw Error('unknown fixture bytes');}
        await fetch('/fixture/native-upload?kind='+kind+(spec?'&index='+spec.referenceIndex+'&invocation='+invocation:''),{method:'POST',body:file});
        if(unknown)throw Error('isolated unknown SDK receipt');
        if(recoverable){instance.tasks[handle].status=3;callbacks.error({stage:'preUpload',res:{status:503,body:'private fixture response'},extra:{errorCode:4000,message:'private fixture response'}});return;}
        complete();
      })();
      if(unknown)return finished.then(()=>handle);
      finished.catch(()=>callbacks.error());
      // Native SDK handles are opaque and can arrive before the completion
      // callback. Numeric video and object image handles cover both clients.
      return Promise.resolve(handle);
    }}}};
    const runtime=()=>({a:()=>uploadService});
    runtime.m={fixtureIoc:function(){'serviceContainer';'resourceStore';'chat-ioc-manager: cannot bind empty service'}};
    window.webpackChunkfixture={push(value){value[2](runtime)}};`;
}
function progressScript() {
  return `const fixtureStore={getState:()=>({userInfo:{user_id_str:'12345'}})};
    function fixtureAccount(){return fixtureStore.getState().userInfo.user_id_str;}
    const fixtureRuntime=()=>({account:fixtureAccount});
    fixtureRuntime.m={fixtureAccountModule:function(){'.getState().userInfo';'user_id_str';'isUserInfoLoaded';'.subscribe(';}};
    window.rspackChunkapp_flow_chat={};
    window.rspackChunkapp_flow_chat=[];
    window.rspackChunkapp_flow_chat.push=value=>value[2](fixtureRuntime);
    if(location.pathname==='/chat/conversation-1'){
      const surface=document.createElement('div');surface.setAttribute('role','application');surface.setAttribute('aria-label','无限画布');surface.style.cssText='width:900px;height:600px';document.body.append(surface);
      window.__fixtureProgressState={key:{canvasId:'workspace-1'},status:{phase:'ready'},document:{itemsById:{}}};
      surface.__reactFiber$fixture={dependencies:{firstContext:{memoizedValue:{runtime:{key:{canvasId:'workspace-1'},getStatus:()=>({phase:'ready'})},binding:{getProjectionState:()=>window.__fixtureProgressState}}}}};
      const refresh=async()=>{const state=await fetch('/fixture/progress-state').then(r=>r.json());if(!state.node)return;const item={id:state.node.id,kind:'video',ext:state.node.ext};window.__fixtureProgressState.document.itemsById={[item.id]:item};surface.innerHTML='<div class="react-flow__node" data-id="'+item.id+'"><div data-canvas-open-resource-id="video:'+item.id+'" data-canvas-generation-state="pending"><div data-canvas-loading-transition="loading"><div role="status" aria-label="正在生成视频">'+state.percent+'%</div></div></div></div><div class="react-flow__node" data-id="other"><div role="status">99%</div></div>';};refresh();window.__fixtureProgressTimer=setInterval(refresh,100);
    }`;
}
module.exports = { references, pageScript, progressScript };

'use strict';
// Tiny, locally encoded PNG/MP4 fixtures; this module never contacts Doubao.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
async function references({jpeg=false}={}) {
  const refs = [];
  // Video first deliberately detects accidental image-first reordering.
  for (const [kind, name, mime] of [['video','reference.mp4','video/mp4'],['image','reference.png',jpeg?'image/jpeg':'image/png']]) {
    const bytes = await fs.readFile(path.join(__dirname, 'fixtures', jpeg&&kind==='image'?'reference.jpg':name));
    refs.push({ bytes, reference: { assetId: 'fixture-' + kind, kind, name, mime, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('hex'), width: 16, height: 16, referenceIndex: refs.length } });
  }
  return refs;
}
function pageScript() {
  return `window.__fixtureSdkMode='normal';
    const uploadService={getUploader(kind){let original;const instance={tasks:{},taskList:{},cancel(){}};return {getInstance(){return instance},pause(key){if(key!==original.handle)throw Error('wrong original handle');instance.tasks[key].status=3;},resume(key){
      if(key!==original.handle)throw Error('wrong original handle');
      instance.tasks[key].status=1;
      void fetch('/fixture/native-resume?kind='+kind,{method:'POST'}).then(()=>original.complete());
    },upload(file,callbacks){
      const unknown=window.__fixtureSdkMode==='unknown',recoverable=window.__fixtureSdkMode==='recoverable',handle=recoverable?'original-'+kind:kind==='video'?37:{opaqueTask:37};
      instance.tasks[handle]={status:1,options:{file},task:{tasks:[]},currentTask:1};instance.taskList[handle]=[{index:0},{index:1}];
      const complete=()=>{callbacks.complete({uploadResult:kind==='image'?{ImageUri:'tos-fixture/reference.png',ImageWidth:16,ImageHeight:16}:{Vid:'vfixturevideo',VideoMeta:{Width:16,Height:16,Duration:1,Format:'mp4',Codec:'h264'}}});delete instance.tasks[handle];delete instance.taskList[handle];};
      original={handle,complete};
      const finished=fetch('/fixture/native-upload?kind='+kind,{method:'POST',body:file}).then(()=>{
        if(unknown)throw Error('isolated unknown SDK receipt');
        if(recoverable){instance.tasks[handle].status=3;callbacks.error({stage:'preUpload',res:{status:503,body:'private fixture response'},extra:{errorCode:4000,message:'private fixture response'}});return;}
        complete();
      });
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

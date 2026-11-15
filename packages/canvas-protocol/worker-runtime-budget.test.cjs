'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {setImmediate:turn}=require('node:timers/promises');
const protocol=require('./core.js'),transfer=require('./reference-transfer.js');
const {createClient}=require('./client.js');
const {createJobState,createPersistence}=require('./worker-runtime.js');
const browserRuntime=()=>{
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
  const context=vm.createContext({structuredClone,setTimeout,clearTimeout,performance});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'worker-runtime.js'),'utf8'),context);
  return context.CanvasWorkerRuntime;
};
const clone=value=>structuredClone(value);
const counters=()=>({getJob:0,events:0,permit:0,reference:0});
const total=value=>Object.values(value).reduce((sum,n)=>sum+n,0);
function clock(){
  let now=0,next=0;const timers=new Map();
  return{now:()=>now,setTimer:(fn,ms)=>{const id=++next;timers.set(id,{at:now+ms,fn});return id;},clearTimer:id=>timers.delete(id),
    async advance(ms){const end=now+ms;for(;;){const due=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;timers.delete(due[0]);due[1].fn();await turn();}now=end;await turn();}};
}

// 真实核心、客户端字节与摘要校验、素材传输和运行时使用封闭桩，不连接网络、浏览器或 SDK。
async function runBudgetFixture({runtime='electron',legacy=false,core=protocol,referenceTransfer=transfer,polls=12,stopAtPermit}={}){
  const time=clock(),count=counters(),controller=new AbortController();
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY1cAAAAASUVORK5CYII=','base64');
  const sha=createHash('sha256').update(bytes).digest('hex');
  const job={id:'cv_budget_'+runtime,attempt:1,phase:'preparing',runtime,sessionId:'budget-session',title:'isolated budget fixture',model:'seedance-2.0-fast',prompt:'{{ref:1}} {{ref:2}} {{ref:3}} {{ref:4}}',params:{mode:'omni',durationSec:15,aspectRatio:'16:9'},
    references:Array.from({length:4},(_,i)=>({assetId:'asset-'+i,referenceIndex:i,kind:'image',name:'same-name.png',mime:'image/png',size:bytes.length,sha256:sha,md5:createHash('md5').update(bytes).digest('hex'),width:1,height:1}))};
  const server={phase:'preparing',checkpoint:{},node:null,generating:false,paused:false};
  const local=[],reported=[],writes=[],journals=[],dispatches=[],grants=[];
  let checkpoint={},generationPolls=0,beforeGeneration,pollingCounts;
  const runtimeApi=runtime==='chrome'?browserRuntime():{createJobState,createPersistence};
  const tasks={canvas_id:'canvas-budget',canvas_sub_id:'sub-budget'};
  const api=createClient({baseUrl:'https://canvas.example',token:'cv.fixture',version:'0.1.18',referencesVersion:1,fetch:async(url,options={})=>{
    const pathname=new URL(url).pathname;
    const response=data=>Response.json({code:0,data});
    if(pathname.includes('/references/')){count.reference++;return new Response(bytes,{headers:{'content-type':'image/png','content-length':String(bytes.length)}});}
    if(pathname.endsWith('/events')){count.events++;const event=JSON.parse(options.body);reported.push(clone(event));server.checkpoint=clone(event.checkpoint);server.phase=event.phase;return response({});}
    if(pathname.endsWith('/permit')){
      count.permit++;const {stage}=JSON.parse(options.body),cp=server.checkpoint;
      // 写意图必须已获网站确认，仅本机落盘不算完成。
      if(stage.startsWith('reference:')||stage.startsWith('register:')){
        const receipt=cp.references?.find(ref=>ref.assetId===stage.slice(stage.indexOf(':')+1));
        assert.ok(receipt,'permit cannot precede confirmed reference intent');
        assert.equal(receipt.phase,stage.startsWith('reference:')?'intent':'register_intent');
      }else assert.equal(cp.stage,stage,'permit cannot precede its exact confirmed intent');
      if(stage===stopAtPermit){server.phase='stopped';return response({allowed:false,stopped:true});}
      grants.push(stage);return response({allowed:true,paused:false,stopped:false});
    }
    count.getJob++;return response({...job,phase:server.phase,paused:server.paused,checkpoint:clone(server.checkpoint)});
  }});
  const state=legacy?null:runtimeApi.createJobState({job,...time,signal:controller.signal,getJob:()=>api.getJob(job.id,job.attempt),onStopped:()=>controller.abort(Object.assign(Error('stopped'),{reason:'stopped'}))});
  const guard=legacy?async()=>{const value=await api.getJob(job.id,job.attempt);if(['stopped','done','failed','attention','review'].includes(value.phase))throw Object.assign(Error('stopped'),{reason:'stopped'});}:()=>state.guard();
  const guardLocal=legacy?guard:()=>state.local();
  const persistence=legacy?null:runtimeApi.createPersistence({...time,writeLocal:async value=>local.push(clone(value)),report:value=>api.event(job.id,job.attempt,value)});
  const persist=async(value,failure,options={})=>{
    checkpoint=clone(value);state?.phase(value.phase);
    const event={phase:value.phase,checkpoint:clone(value),...(failure?{reason:failure.reason,...(failure.diagnostic?{diagnostic:failure.diagnostic}:{})}:{})};
    if(legacy){local.push(clone(event));await api.event(job.id,job.attempt,event);}
    else await persistence.persist(event,{confirm:!!failure||options.confirm===true,failure});
  };
  const permit=async(value,stage)=>{const reply=await api.permit(job.id,job.attempt,stage||value.stage);if(reply.stopped)throw Object.assign(Error('stopped'),{reason:'stopped'});return reply.allowed===true;};
  const request=async(endpoint,body)=>{
    if(endpoint.endsWith('doc/create')){writes.push('workspace');return{conversation_id:'conversation-budget',snapshot:{canvas_workspace_id:'workspace-budget'}};}
    if(endpoint.endsWith('doc/actions')){writes.push('node');server.node=clone(body.req.actions[0].target_item);return{is_success:true,results:[{result_code:0,result_item:clone(server.node)}]};}
    if(endpoint==='/alice/resource/register'){writes.push('register');return Object.fromEntries(body.resource_list.map(ref=>[ref.uri,{resource_id:'resource-'+writes.length}]));}
    if(endpoint.endsWith('tool/exec')){
      writes.push('generation');assert.equal(checkpoint.stage,'exec_intent');assert.equal(server.checkpoint.stage,'exec_intent');
      const operation=body.req.execute_request.operation;
      assert.deepEqual(operation.attachments.map(value=>value.prompt_placeholder),job.references.map((_,i)=>'{{ref:'+(i+1)+'}}'));
      server.generating=true;server.node.asset={status:1,gen_task_info:{request_id:body.req.execute_request.request_id,extras:tasks},video_info:{}};
      return{canvas_workspace_id:'workspace-budget',binding_item:clone(server.node),task_snapshot:{request_id:body.req.execute_request.request_id}};
    }
    if(endpoint.endsWith('doc/get')){
      if(server.generating){
        if(!beforeGeneration)beforeGeneration=clone(count);
        generationPolls++;
        if(generationPolls===polls){server.node.asset.status=2;server.node.asset.video_info={video_model:JSON.stringify({video_list:{main:{main_url:Buffer.from('https://media.doubaocdn.com/isolated.mp4?lr=unwatermarked').toString('base64')}}})};pollingCounts=Object.fromEntries(Object.keys(count).map(key=>[key,count[key]-beforeGeneration[key]]));}
      }
      return{snapshot:{canvas_workspace_id:'workspace-budget',version:'3',doc:{items:server.node?{[server.node.id]:clone(server.node)}:{}}},idgen_session:'Abc1234567'};
    }
    assert.fail('unexpected closed fixture endpoint');
  };
  const page=async(action,{reference,requestId})=>{
    if(action==='dispatch'){assert.ok(grants.includes('reference:'+reference.assetId));assert.notEqual(server.phase,'stopped');dispatches.push(reference.referenceIndex);return{ok:true,phase:'uploading'};}
    if(action==='wait'||action==='start'){
      if(action==='start'){assert.ok(grants.includes('reference:'+reference.assetId));dispatches.push(reference.referenceIndex);}
      await turn();return{ok:true,phase:'uploaded',receipt:{assetId:reference.assetId,referenceIndex:reference.referenceIndex,sha256:reference.sha256,width:1,height:1,uri:'tos-cn-fixture/'+reference.assetId,format:'png'}};
    }
    return{ok:true,phase:action==='prepare'?'prepared':'receiving'};
  };
  const pool=referenceTransfer.createResources();
  try{
    // 对齐宿主进入 runJob 前的首次状态核对。
    await guard();
    const result=await core.runJob({job,checkpoint,parallelReferences:true,serialize:referenceTransfer.createSerialQueue(),request,persist,guard,guardLocal,authorizeWrite:permit,
      now:()=>1000+time.now(),randomId:()=> '12345678-1234-1234-1234-123456789abc',sleep:ms=>time.advance(ms),
      uploadReference:(reference,requestId,authorize,dispatched)=>referenceTransfer.uploadReference({worker:api,job,reference,requestId,page,authorize,dispatched,guard,guardLocal,signal:controller.signal,pool,record:async value=>journals.push(clone(value))}),
      ...(legacy?{observeProgress:async()=>undefined,onGenerationProgress:async()=>assert.fail('no upstream percentage in this fixture')}:{})});
    if(persistence)await persistence.flush();
    assert.equal(result.checkpoint.references.length,4);assert.equal(journals.length,4);assert.equal(pool.state.active,0);
    return{runtime,mode:legacy?'legacy':'runtime',beforeGeneration,pregenerationTotal:total(beforeGeneration),polling:pollingCounts,pollingTotal:total(pollingCounts),generationPolls,pollingAverage:total(pollingCounts)/generationPolls,total:clone(count),localWrites:local.length,upstreamWrites:writes,dispatches,grants,referenceAssetOrder:result.checkpoint.references.map(ref=>ref.assetId)};
  }finally{await persistence?.close();await state?.close();api.abort();}
}
module.exports={runBudgetFixture};

if(require.main===module){
for(const runtime of ['electron','chrome'])test(runtime+' four-image runJob respects the request budget and original intent/receipt order',{timeout:5000},async t=>{
  const result=await runBudgetFixture({runtime});
  assert.ok(result.pregenerationTotal<=35,JSON.stringify(result));
  assert.ok(result.pollingAverage<=1,JSON.stringify(result));
  assert.equal(result.beforeGeneration.reference,4);
  assert.equal(result.beforeGeneration.permit,11);
  assert.deepEqual(result.referenceAssetOrder,['asset-0','asset-1','asset-2','asset-3']);
  assert.deepEqual(result.dispatches,[0,1,2,3]);
  assert.equal(result.upstreamWrites.filter(value=>value==='generation').length,1);
  assert.equal(result.upstreamWrites.filter(value=>value==='workspace').length,1);
  assert.equal(result.upstreamWrites.filter(value=>value==='node').length,1);
  assert.equal(result.upstreamWrites.filter(value=>value==='register').length,4);
  t.diagnostic(JSON.stringify(result));
});

test('a stopped permit prevents the next SDK dispatch without replacing the original task',{timeout:5000},async()=>{
  await assert.rejects(runBudgetFixture({stopAtPermit:'reference:asset-2'}),{reason:'stopped'});
});

}

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {runJob,ProtocolError}=require('./core.js');
const clone=structuredClone;
function fixture(options={}){
  const source={jobId:'cv_original',attempt:1,marker:'cv_original:1',requestId:'old-request',taskIds:{canvas_id:'old-task',canvas_sub_id:'old-sub'}};
  const references=[0,1].map(i=>({assetId:'asset-'+i,referenceIndex:i,kind:'image',name:'同名.png',mime:'image/png',size:10,sha256:String(i).repeat(64),md5:String(i).repeat(32),width:4,height:3}));
  const receipts=references.map(ref=>({assetId:ref.assetId,referenceIndex:ref.referenceIndex,sha256:ref.sha256,phase:'registered',uri:'tos-fixture/image-'+ref.referenceIndex+'.png',format:'png',width:4,height:3,resourceId:'resource-'+ref.referenceIndex}));
  if(options.video){
    references.push({assetId:'asset-video',referenceIndex:2,kind:'video',name:'reference.mp4',mime:'video/mp4',size:20,sha256:'f'.repeat(64),md5:'f'.repeat(32),width:4,height:3});
    receipts.push({assetId:'asset-video',referenceIndex:2,sha256:'f'.repeat(64),phase:'registered',vid:'vfixture',format:'mp4',codec:'h264',duration:5,width:4,height:3,resourceId:'resource-video'});
  }
  const job={id:'cv_retry',attempt:1,sessionId:'profile_original',prompt:'第一张{{ref:1}}，第二张{{ref:2}}',params:{mode:'omni',durationSec:15,aspectRatio:'16:9'},references,retrySource:source};
  let cp={schemaVersion:1,jobId:job.id,attempt:1,phase:'preparing',stage:'node_ready',submission:'none',conversationId:'conversation',workspaceId:'workspace',workspaceVersion:'9',idgenSession:'seed',itemId:'original-node',deadlineAt:120000,references:receipts};
  let node={id:cp.itemId,type:102,ext:{mojian_canvas_protocol_v1:source.marker},asset:{status:3,gen_task_info:{code:2,request_id:source.requestId,extras:source.taskIds}}};
  const calls=[],saved=[];let grants=0,nonce=0,readyFailure=options.readyFailure;
  const request=async(path,body)=>{
    calls.push({path,body:clone(body)});
    if(path.endsWith('doc/get'))return {snapshot:{canvas_workspace_id:cp.workspaceId,version:'10',doc:{items:{[node.id]:clone(node)}}}};
    assert.ok(path.endsWith('tool/exec'),'retry must not create, upload or register');
    assert.equal(cp.stage,'exec_intent');assert.equal(cp.submission,'intent');
    assert.equal(body.req.biding_item.id,'original-node');
    assert.equal(body.req.execute_request.operation.generate_type,1);
    assert.deepEqual(body.req.execute_request.operation.attachments.map(a=>a.image?.uri??a.video?.vid),receipts.map(r=>r.uri??r.vid));
    assert.deepEqual(body.req.execute_request.operation.attachments.map(a=>a.prompt_placeholder),options.video?['{{ref:1}}','{{ref:2}}','{{ref:3}}']:['{{ref:1}}','{{ref:2}}']);
    node={...node,asset:{status:2,gen_task_info:{request_id:cp.requestId,extras:{canvas_id:'new-task',canvas_sub_id:'new-sub'}},video_info:{video_model:JSON.stringify({video_list:{main:{main_url:Buffer.from('https://media.doubaocdn.com/result.mp4?lr=unwatermarked').toString('base64')}}})}}};
    if(options.oldReceipt)node.asset.gen_task_info.extras=source.taskIds;
    if(options.lost)throw Error('lost response');
    return {canvas_workspace_id:cp.workspaceId,binding_item:clone(node),task_snapshot:{request_id:cp.requestId}};
  };
  const run=()=>runJob({job,checkpoint:clone(cp),request,now:()=>1000,randomId:()=>options.distinctIds?'new-request-'+(++nonce):'new-request',beforeWrite:async()=>{if(readyFailure){readyFailure=false;throw new ProtocolError('session_unavailable');}},persist:async value=>{cp=clone(value);saved.push(cp);},authorizeWrite:async()=>++grants===1,sleep:async()=>{},uploadReference:()=>assert.fail('reference uploaded'),recoverReference:()=>assert.fail('reference recovered')});
  return {job,calls,saved,run,get cp(){return cp;},get node(){return node;},get grants(){return grants;}};
}
test('original-node retry reuses ordered same-name reference receipts and creates only one new submission',async()=>{
  const h=fixture();const before=clone(h.job.retrySource);
  const result=await h.run();assert.equal(result.mediaUrl,'https://media.doubaocdn.com/result.mp4?lr=unwatermarked');
  assert.equal(h.calls.filter(c=>c.path.endsWith('tool/exec')).length,1);assert.equal(h.grants,1);
  assert.notEqual(h.cp.requestId,before.requestId);assert.notDeepEqual(h.cp.taskIds,before.taskIds);assert.deepEqual(h.job.retrySource,before);
});
test('lost retry response is recovered by its new request ID without a second write',async()=>{
  const h=fixture({lost:true});await assert.rejects(h.run(),{reason:'submission_unknown'});
  const second=await h.run();assert.match(second.mediaUrl,/result.mp4/);assert.equal(h.grants,1);assert.equal(h.calls.filter(c=>c.path.endsWith('tool/exec')).length,1);
});
test('source-node changes, missing node, mismatched marker and string review code cannot submit',async()=>{
  for(const mutate of [n=>{n.asset.status=1;},n=>{n.asset.gen_task_info.code='2';},n=>{n.asset.gen_task_info.extras={canvas_id:'other',canvas_sub_id:'other'};},n=>{n.asset.gen_task_info.request_id='other';},n=>{n.ext.mojian_canvas_protocol_v1='other:1';},n=>{n.type=101;}]){
    const h=fixture();mutate(h.node);await assert.rejects(h.run());assert.equal(h.grants,0);assert.equal(h.calls.filter(c=>c.path.endsWith('tool/exec')).length,0);
  }
});
test('old generation acceptance is never accepted as the retry result',async()=>{
  const h=fixture({oldReceipt:true});await assert.rejects(h.run(),{reason:'submission_unknown'});await assert.rejects(h.run(),{reason:'submission_unknown'});assert.equal(h.grants,1);
});
test('retry cannot fall back to a new workspace or an upload if a checkpoint is lost',async()=>{
  const h=fixture();h.cp.stage='new';await assert.rejects(h.run(),{reason:'checkpoint_invalid'});assert.equal(h.calls.length,0);
});
test('registered video receipt is reused alongside same-name images without file transfer or re-registration',async()=>{
  const h=fixture({video:true});const result=await h.run();assert.match(result.mediaUrl,/result.mp4/);assert.equal(h.calls.filter(c=>c.path.endsWith('tool/exec')).length,1);assert.equal(h.cp.references[2].vid,'vfixture');
});
test('explicit continuation after a pre-grant environment failure preserves the first retry request ID',async()=>{
  const h=fixture({readyFailure:true,distinctIds:true});await assert.rejects(h.run(),{reason:'session_unavailable'});
  const first=h.cp.requestId;assert.equal(h.cp.stage,'node_ready');assert.equal(h.grants,0);
  await h.run();assert.equal(h.cp.requestId,first);assert.equal(h.grants,1);assert.equal(h.calls.filter(c=>c.path.endsWith('tool/exec')).length,1);
});

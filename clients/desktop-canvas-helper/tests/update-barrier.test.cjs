'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createUpdateBarrier } = require('../app/update-barrier.cjs');

function fixture(options = {}) {
  let frozen = false;
  const connection = options.connection || {};
  const barrier = createUpdateBarrier({ freeze: () => { frozen = true; }, currentConnection: () => connection, readConnection: async () => connection, getJob: async () => options.job, ...options, activity: () => typeof options.activity === 'function' ? options.activity() : options.activity || {} });
  return { barrier:async()=>{const value=await barrier();return value?.code??value;},inspect:barrier,frozen:()=>frozen };
}

test('并发产生的多个原上传 intent 仍阻止安装，不因某一张已有回执放行',async()=>{
  const connection={pendingJob:{id:'cv_original',attempt:1}}
  const references=[{assetId:'a',referenceIndex:0,phase:'uploaded'},{assetId:'b',referenceIndex:1,phase:'intent'},{assetId:'c',referenceIndex:2,phase:'intent'}]
  for(const phase of ['preparing','review','attention']){
    const result=await fixture({connection,job:{id:'cv_original',attempt:1,phase,checkpoint:{schemaVersion:1,references}}}).barrier()
    assert.equal(result,phase==='preparing'?'pending_task':'pending_review')
  }
});
test('installation freezes claims before any asynchronous work and rejects in-flight operations', async () => {
  for (const [field, reason] of [['active','task_active'],['claimInFlight','claim_in_flight'],['pairInFlight','pairing_in_flight']]) {
    const f = fixture({ activity: { [field]: true }, readConnection: () => { throw Error('must not read'); } });
    const result = f.barrier(); assert.equal(f.frozen(), true); assert.equal(await result, reason);
  }
});
test('installation requires exact durable connection and pending task identity', async () => {
  assert.equal(await fixture({ connection: { token: 'private' }, readConnection: async () => ({ token: 'changed' }) }).barrier(), 'connection_unknown');
  assert.equal(await fixture({ readConnection: async () => { throw Error('private error'); } }).barrier(), 'storage_unknown');
  assert.equal(await fixture({ connection: { pendingJob: { id: 'cv_original', attempt: 1 } }, readConnection: async () => ({}) }).barrier(), 'storage_unknown');
});
test('review, attention and unknown original task states never permit installer launch', async () => {
  const connection = { pendingJob: { id: 'cv_original', attempt: 1 } };
  for (const phase of ['review', 'attention', 'preparing', 'accepted', 'generating', 'downloading']) {
    const expected = ['review','attention'].includes(phase) ? 'pending_review' : 'pending_task';
    assert.equal(await fixture({ connection, job: { id: 'cv_original', attempt: 1, phase } }).barrier(), expected);
  }
  assert.equal(await fixture({ connection, job: { id: 'cv_original', attempt: 2, phase: 'done' } }).barrier(), 'state_unknown');
  assert.equal(await fixture({ connection, getJob: async () => { throw Error('offline'); } }).barrier(), 'state_unknown');
});
test('unpaired idle state or confirmed original terminal state permits explicit installation', async () => {
  assert.equal(await fixture().barrier(), null);
  for (const phase of ['done', 'failed', 'stopped']) assert.equal(await fixture({ connection: { pendingJob: { id: 'cv_original', attempt: 1 } }, job: { id: 'cv_original', attempt: 1, phase,reclaimable:true } }).barrier(), null);
});
test('a late claim or task appearing while durable storage is read still blocks installation', async () => {
  let activity = {};
  let release;
  const stored = new Promise(resolve => { release = resolve; });
  const f = fixture({ activity: () => activity, readConnection: () => stored });
  const result = f.barrier();
  assert.equal(f.frozen(), true);
  activity = { claimInFlight: true };
  release({});
  assert.equal(await result, 'claim_in_flight');
});
test('安装更新检查全部并行任务及停止后仍未知的原提交',async()=>{
  const connection={scheduler:{pending:{a:{id:'cv_a',attempt:1},b:{id:'cv_b',attempt:1}}}};
  const checked=[];
  const result=await fixture({connection,getJob:async(id,attempt)=>{checked.push(id);return {id,attempt,phase:id==='cv_a'?'done':'stopped',reclaimable:id==='cv_a'};}}).barrier();
  assert.deepEqual(checked,['cv_a','cv_b']);assert.equal(result,'pending_review');
  assert.equal(await fixture({connection:{scheduler:{claim:'unknown-claim',pending:{}}}}).barrier(),'claim_unknown');
});

test('only a stopped, unsubmitted upload with both original checkpoints can use preservation',async()=>{
  const job={id:'cv_original',attempt:1},connection={pendingJob:job};
  const checkpoint={schemaVersion:1,jobId:job.id,attempt:1,stage:'workspace_ready',submission:'none'};
  const remote={...job,phase:'stopped',submission:'none',reclaimable:false,checkpoint};
  const check=options=>createUpdateBarrier({freeze:()=>{},activity:()=>({}),collectSources:async()=>({issues:[],sources:[{read:async()=>connection,current:()=>connection,getJob:async()=>remote,readCheckpoint:async()=>checkpoint,...options}]} )});
  assert.equal((await check()()).code,'pending_review','old callers cannot install without a preservation handler');
  const result=await check()({allowPreservation:true});assert.equal(result.code,'preserved_tasks');assert.match(result.preservation.signature,/^[a-f0-9]{64}$/);
  for(const change of [{phase:'review'},{phase:'accepted'},{submission:'unknown'},{checkpoint:{...checkpoint,requestId:'original_request'}},{checkpoint:{...checkpoint,attempt:2}}]){
    const value=await check({getJob:async()=>({...remote,...change})})({allowPreservation:true});assert.notEqual(value.code,'preserved_tasks');
  }
  assert.notEqual((await check({readCheckpoint:async()=>({...checkpoint,submission:'accepted'})})({allowPreservation:true})).code,'preserved_tasks');
  assert.notEqual((await check({readCheckpoint:async()=>null})({allowPreservation:true})).code,'preserved_tasks');
});

test('only quiescent dormant credentials and unknown claims allow verified preservation',async()=>{
  const config={token:'private',pendingJob:{id:'cv_old',attempt:1}},calls=[];
  let quiescent=false;
  const barrier=createUpdateBarrier({freeze:()=>{},activity:()=>({}),collectSources:async()=>({issues:[],sources:[{retained:true,quiescent,read:async()=>config,current:()=>config,getJob:async()=>{calls.push('network');throw Error('revoked');}}]})});
  assert.equal((await barrier({allowPreservation:true})).code,'state_unknown');assert.deepEqual(calls,['network']);calls.length=0;quiescent=true;
  assert.equal((await barrier({allowPreservation:true})).code,'preserved_tasks');assert.deepEqual(calls,[]);
  config.scheduler={claim:'unknown_original_claim'};
  assert.equal((await barrier({allowPreservation:true})).code,'preserved_tasks');
  assert.equal((await barrier()).code,'claim_unknown');
});

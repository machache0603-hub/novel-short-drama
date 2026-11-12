'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRegistry, createRunner, pendingJobs, createGate, reconcileJobs } = require('./scheduler.js');
const clone = value => structuredClone(value);
function fixture(initial = {}) {
  let data = clone(initial), fail = false;
  const registry = createRegistry({ read: async () => clone(data), write: async value => { if (fail) throw Error('disk_full'); data = clone(value); } });
  return { registry, read: () => clone(data), fail: value => { fail = value; } };
}
const waitUntil = async predicate => { for (let i=0;i<100;i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve,5)); } assert.fail('condition not reached'); };

test('旧单项任务迁入多任务登记，未知领取重放同一编号，重新配对不重置会话', async () => {
  const f = fixture({ pendingJob:{id:'cv_old',attempt:1},token:'original' });
  const original = await f.registry.initialize();
  const intent = await f.registry.intent([]);
  const restarted = fixture(f.read()); await restarted.registry.initialize();
  assert.deepEqual(await restarted.registry.intent([]),intent);
  await restarted.registry.received({id:'cv_new',attempt:1,sessionId:original.sessionId},{attempts:1});
  await restarted.registry.replaceConnection({token:'replacement'});
  assert.equal(restarted.read().scheduler.sessionId,original.sessionId);
  assert.deepEqual(pendingJobs(restarted.read()).map(j=>j.id),['cv_old','cv_new']);
  await restarted.registry.release({id:'cv_old',attempt:1,phase:'stopped',reclaimable:false});
  assert.equal(pendingJobs(restarted.read()).length,2);
  await restarted.registry.release({id:'cv_old',attempt:1,phase:'done',reclaimable:true});
  assert.deepEqual(pendingJobs(restarted.read()).map(j=>j.id),['cv_new']);
});
test('本地持久绑定失败时不执行任务，迟到的领取结果不会遗失',async()=>{
  const f=fixture();await f.registry.initialize();
  let calls=0,started=0;
  const runner=createRunner({registry:f.registry,enabled:()=>true,claim:async intent=>{calls++;f.fail(true);return {job:{id:'cv_one',attempt:1,sessionId:intent.sessionId}};},run:async()=>{started++;}});
  await assert.rejects(runner.tick(),/disk_full/);
  assert.equal(started,0);assert.equal(runner.active.size,0);assert.equal(calls,1);
  assert.ok(f.read().scheduler.claim);
});
test('两项在第一项结束前同时运行，暂停领取不打断原任务，单项失败不清除其他项',async()=>{
  const f=fixture();await f.registry.initialize();
  const releases=[],started=[],claimed=[];let enabled=true,index=0;
  const runner=createRunner({registry:f.registry,enabled:()=>enabled,
    claim:async intent=>{claimed.push(clone(intent));const n=++index;return {job:n<=2?{id:'cv_'+n,attempt:1,sessionId:intent.sessionId}:null};},
    run:async(job,state)=>{started.push(job.id);await new Promise((resolve,reject)=>releases.push({resolve,reject,state}));},
  });
  await runner.tick();await waitUntil(()=>started.length===2);
  assert.equal(runner.active.size,2);
  assert.deepEqual(claimed[1].active,['cv_1']);
  enabled=false;await runner.tick();assert.equal(claimed.length,2);
  releases[0].reject(Error('one failed'));await waitUntil(()=>runner.active.size===1);
  assert.equal(releases[1].state.controller.signal.aborted,false);
  assert.equal(pendingJobs(f.read()).length,2);
  runner.abort();assert.equal(releases[1].state.controller.signal.aborted,true);
  releases[1].resolve();await waitUntil(()=>runner.active.size===0);
});
test('并发本地保存不会覆盖另一项，未知结果和非原会话不能被回收',async()=>{
  const f=fixture();const s=await f.registry.initialize();
  await Promise.all([1,2].map(i=>f.registry.received({id:'cv_'+i,attempt:1,sessionId:s.sessionId})));
  assert.equal(pendingJobs(f.read()).length,2);
  await assert.rejects(f.registry.received({id:'cv_wrong',attempt:1,sessionId:'other-session'}),/identity_mismatch/);
  await f.registry.release({id:'cv_1',attempt:1,phase:'stopped'});
  assert.equal(pendingJobs(f.read()).length,2);
});
test('成片传输有界排队并在失败后释放名额',async()=>{
  const gate=createGate(1);let inFlight=0,peak=0;
  const results=await Promise.allSettled(Array.from({length:10},(_,i)=>gate(async()=>{
    inFlight++;peak=Math.max(peak,inFlight);await new Promise(resolve=>setTimeout(resolve,2));inFlight--;if(i===3)throw Error('upload failed');return i;
  })));
  assert.equal(peak,1);assert.equal(inFlight,0);assert.equal(results.filter(r=>r.status==='fulfilled').length,9);
});
test('重启或迟到发布后只回收明确完成的闲置任务，未知和活动任务保持',async()=>{
  const f=fixture();const s=await f.registry.initialize();
  for(const id of ['done','unknown','active','wrong'])await f.registry.received({id:'cv_'+id,attempt:1,sessionId:s.sessionId});
  const cleanup=[],reads=[];
  await reconcileJobs({connection:f.read(),active:new Map([['cv_active:1',{}]]),registry:f.registry,
    getJob:async job=>{reads.push(job.id);return {...job,attempt:job.id==='cv_wrong'?2:1,reclaimable:job.id!=='cv_unknown'};},
    cleanup:async job=>{cleanup.push(job.id);},
  });
  assert.deepEqual(cleanup,['cv_done']);assert.ok(!reads.includes('cv_active'));
  assert.deepEqual(pendingJobs(f.read()).map(j=>j.id),['cv_unknown','cv_active','cv_wrong']);
});

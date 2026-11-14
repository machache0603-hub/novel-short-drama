'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {ProfilePool}=require('../app/profile-pool.cjs');
const {Store,writeJson}=require('../app/storage.cjs');
const {createUpdateBarrier}=require('../app/update-barrier.cjs');
async function fixture(t,{runtime='electron',count=2}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-update-pool-'));
 t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('mojian-update-pool-'));await fs.rm(root,{recursive:true,force:true});});
 const ids=Array.from({length:count},(_,i)=>'profile_update_12345678_'+i),calls=[],jobs=new Map(),configs=[];
 const connection={deviceId:'fixture_device',baseUrl:'https://canvas.example',token:'fixture-private-token',runtime,name:runtime==='chrome'?'个人 Chrome':'本机 EXE'};
 const remote={sequence:count,sessions:ids.map(id=>({id,closed:false}))};
 const client=config=>({profiles:async()=>{calls.push('profiles');return structuredClone(remote);},getJob:async id=>{calls.push(id);assert.equal(jobs.get(id).sessionId,config.scheduler.sessionId);return structuredClone(jobs.get(id));}});
 const pool=new ProfilePool({root,connection,safeStorage:{isEncryptionAvailable:()=>false},client,scheduler:require('../../../packages/canvas-protocol/scheduler.js'),pages:{open:()=>assert.fail('no page may open'),close:()=>assert.fail('no page may close'),clear:()=>assert.fail('no browser data may clear')},run:()=>assert.fail('no task may run'),enabled:()=>false});
 // Constructor page factory must be inert in this fixture and in real sources.
 return{root,pool,ids,remote,calls,jobs,configs,connection,async seed(){
  await writeJson(path.join(root,'pool.json'),{schemaVersion:1,deviceId:connection.deviceId,sequence:count,capacity:3,sessions:Object.fromEntries(remote.sessions.map(p=>[p.id,p]))});
  for(const[index,id]of ids.entries()){
   const job={id:'cv_update_'+index,attempt:1,title:String(87+index),sessionId:id,phase:'review',reclaimable:false};jobs.set(job.id,job);
   await pool.profiles.create(runtime,id);await pool.profiles.bind(id,job);
   const store=new Store(path.join(root,'executors',id),pool.safeStorage),config={...connection,scheduler:{sessionId:id,workerId:'worker_update_12345678',pending:{[job.id+':1']:{id:job.id,attempt:1,sessionId:id}}}};
   configs.push(config);await store.saveConfig(config);
  }
 },barrier(options={}){return createUpdateBarrier({freeze:()=>{},activity:()=>({active:false,claimInFlight:pool.claiming}),collectSources:()=>pool.updateSources(),...options});}};
}

test('uninitialized pool with no remote sessions is safely inspected without allocating or initializing',async t=>{
 const f=await fixture(t,{count:0});assert.equal(f.pool.initialized,false);assert.equal(await f.barrier()(),null);assert.deepEqual(f.calls,['profiles']);assert.equal(f.pool.initialized,false);assert.deepEqual(await fs.readdir(f.root),[]);
});
test('both runtimes list every pending original job without misclassifying it as a claim',async t=>{
 for(const runtime of ['electron','chrome']){
  const f=await fixture(t,{runtime});await f.seed();const before=await fs.readFile(path.join(f.root,'pool.json'));
  assert.equal(f.pool.initialized,false);const result=await f.barrier()();
  assert.equal(result.code,'pending_review');assert.equal(result.blockerCount,2);assert.deepEqual(result.blockers.map(x=>[x.title,x.runtime,x.code]),[['87',runtime,'pending_review'],['88',runtime,'pending_review']]);
  assert.deepEqual(f.calls.sort(),['profiles','cv_update_0','cv_update_1'].sort());assert.deepEqual(await fs.readFile(path.join(f.root,'pool.json')),before);assert.equal(f.pool.initialized,false);assert.equal(JSON.stringify(result).includes('fixture-private-token'),false);assert.equal(JSON.stringify(result).includes(f.root),false);
 }
});
test('confirmed terminal jobs allow installation without deleting original durable registrations',async t=>{
 const f=await fixture(t);await f.seed();
 f.jobs.get('cv_update_0').phase='done';f.jobs.get('cv_update_0').reclaimable=true;f.jobs.get('cv_update_1').phase='stopped';
 assert.equal((await f.barrier()()).blockers[0].jobId,'cv_update_1');
 f.jobs.get('cv_update_1').reclaimable=true;assert.equal(await f.barrier()(),null);
 const value=await new Store(path.join(f.root,'executors',f.ids[1]),f.pool.safeStorage).config();assert.equal(Object.keys(value.scheduler.pending).length,1);
});
test('unknown original claim and profile allocation retain distinct closed blockers',async t=>{
 const f=await fixture(t,{count:1});await f.seed();f.jobs.get('cv_update_0').phase='done';f.jobs.get('cv_update_0').reclaimable=true;
 const store=new Store(path.join(f.root,'executors',f.ids[0]),f.pool.safeStorage);const config=await store.config();config.scheduler.claim='original_claim_12345678';await store.saveConfig(config);
 assert.equal((await f.barrier()()).code,'claim_unknown');
 const record=await f.pool.profiles.load(f.ids[0]);record.cleared=true;await writeJson(f.pool.profiles.file(f.ids[0]),record);f.remote.sessions[0].closed=true;
 assert.equal((await f.barrier()()).code,'claim_unknown','even a closed profile retains an unresolved original claim');
 const p=path.join(f.root,'pool.json'),state=JSON.parse(await fs.readFile(p,'utf8'));state.intent={requestId:'original_request',sequence:2};await writeJson(p,state);
 const result=await f.barrier()();assert.equal(result.code,'profile_intent_unknown');assert.ok(result.blockers.some(x=>x.code==='claim_unknown'));assert.deepEqual(JSON.parse(await fs.readFile(p,'utf8')).intent,state.intent);
});

test('confirmed closed and locally cleared profiles do not depend on pruned historical task endpoints',async t=>{
 const f=await fixture(t,{count:1});await f.seed();
 const store=new Store(path.join(f.root,'executors',f.ids[0]),f.pool.safeStorage),config=await store.config();config.scheduler.pending={};await store.saveConfig(config);
 const record=await f.pool.profiles.load(f.ids[0]);record.cleared=true;await writeJson(f.pool.profiles.file(f.ids[0]),record);f.remote.sessions[0].closed=true;f.jobs.clear();
 assert.equal(await f.barrier()(),null);assert.deepEqual(f.calls,['profiles']);assert.equal(Object.keys((await f.pool.profiles.load(f.ids[0])).jobs).length,1);
});
test('missing metadata with remote sessions, mismatched identity and unreadable state never create replacement profiles',async t=>{
 const f=await fixture(t,{count:1});assert.equal((await f.barrier()()).code,'storage_unknown');await f.seed();
 const store=new Store(path.join(f.root,'executors',f.ids[0]),f.pool.safeStorage),config=await store.config();config.deviceId='other_device';await store.saveConfig(config);assert.equal((await f.barrier()()).code,'connection_unknown');
 await fs.writeFile(path.join(f.root,'pool.json'),'not valid JSON');assert.equal((await f.barrier()()).code,'storage_unknown');assert.equal(f.pool.initialized,false);
});
test('identity or attempt changes during inspection and bounded unavailable reads keep installation blocked',async t=>{
 const connection={token:'private',scheduler:{pending:{one:{id:'cv_original',attempt:1}}}};
 let reads=0;const factory=extra=>createUpdateBarrier({freeze:()=>{},activity:()=>({}),readConnection:async()=>connection,currentConnection:()=>connection,getJob:async()=>({id:'cv_original',attempt:2,phase:'done',reclaimable:true}),...extra});
 assert.equal((await factory({})()).code,'state_unknown');
 assert.equal((await factory({getJob:async()=>{connection.scheduler.claim='late_original_claim';return{id:'cv_original',attempt:1,phase:'done',reclaimable:true};}})()).code,'storage_unknown');
 delete connection.scheduler.claim;assert.equal((await factory({timeoutMs:15,getJob:async()=>{reads++;return new Promise(()=>{});}})()).code,'state_unknown');assert.equal(reads,1);
});

test('original profile bindings still protect an unknown task when the scheduler registry is missing it',async t=>{
 const f=await fixture(t,{count:1});await f.seed();
 const store=new Store(path.join(f.root,'executors',f.ids[0]),f.pool.safeStorage),config=await store.config();config.scheduler.pending={};await store.saveConfig(config);
 const result=await f.barrier()();assert.equal(result.code,'pending_review');assert.equal(result.blockers[0].jobId,'cv_update_0');assert.equal(Object.keys((await store.config()).scheduler.pending).length,0);
});

test('conflicting local task keys and a response for another profile cannot authorize an update',async t=>{
 const f=await fixture(t,{count:1});await f.seed();
 f.jobs.get('cv_update_0').sessionId='another_original_session';
 // Keep the transport fixture permissive to verify the barrier's own check.
 f.pool.client=config=>({profiles:async()=>structuredClone(f.remote),getJob:async()=>structuredClone(f.jobs.get('cv_update_0'))});
 assert.equal((await f.barrier()()).code,'state_unknown');
 const store=new Store(path.join(f.root,'executors',f.ids[0]),f.pool.safeStorage),config=await store.config();config.scheduler.pending['cv_update_0:1']={id:'cv_other',attempt:2,sessionId:f.ids[0]};await store.saveConfig(config);
 assert.equal((await f.barrier()()).code,'storage_unknown');
});

test('archived pools in both runtimes can be inventoried without revoked credentials and retain unknown claim protection',async t=>{
 for(const runtime of ['electron','chrome']){
  const f=await fixture(t,{runtime,count:1});await f.seed();
  f.pool.client=()=>({profiles:()=>assert.fail('dormant connection must not request the server'),getJob:()=>assert.fail('dormant connection must not request jobs')});
  const barrier=createUpdateBarrier({freeze:()=>{},activity:()=>({}),collectSources:()=>f.pool.updateSources({retained:true})});
  assert.equal((await barrier({allowPreservation:true})).code,'preserved_tasks');assert.equal(f.pool.initialized,false);
  const store=new Store(path.join(f.root,'executors',f.ids[0]),f.pool.safeStorage),config=await store.config();config.scheduler.claim='original_unknown_claim';await store.saveConfig(config);
  assert.equal((await barrier({allowPreservation:true})).code,'claim_unknown');
 }
});

test('stopped unsubmitted uploads in both runtimes require the original local checkpoint before preservation',async t=>{
 for(const runtime of ['electron','chrome']){
  const f=await fixture(t,{runtime,count:1});await f.seed();const job=f.jobs.get('cv_update_0');
  Object.assign(job,{phase:'stopped',submission:'none',checkpoint:{schemaVersion:1,jobId:job.id,attempt:job.attempt,stage:'workspace_ready',submission:'none'}});
  assert.equal((await f.barrier()({allowPreservation:true})).code,'pending_review');
  const store=new Store(path.join(f.root,'executors',f.ids[0]),f.pool.safeStorage);await store.saveCheckpoint(job,job.checkpoint);
  assert.equal((await f.barrier()({allowPreservation:true})).code,'preserved_tasks');
  assert.equal(Object.keys((await store.config()).scheduler.pending).length,1);assert.deepEqual(await store.checkpoint(job),job.checkpoint);
 }
});

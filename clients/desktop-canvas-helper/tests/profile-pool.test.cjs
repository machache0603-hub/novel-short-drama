'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {ProfilePool}=require('../app/profile-pool.cjs');
const {writeJson}=require('../app/storage.cjs');
const scheduler=require('../../../packages/canvas-protocol/scheduler.js');
const delay=()=>new Promise(resolve=>setTimeout(resolve,5));
async function until(predicate){const deadline=Date.now()+3000;while(!predicate()){assert.ok(Date.now()<deadline,'timed out waiting for durable pool state');await delay();}}

test('retained idle session closes its windows, preserves its identity and waits for an execution slot to retry',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-retained-retry-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const sessions=[{id:'profile_retained_12345678',deviceId:'device_fixture',profileSequence:1,attempts:1,retryHoldUntil:new Date(Date.now()+1800000).toISOString()}];
 let acquired=0,releaseNormal,releaseRetry;const started=[],closed=[];
 const running=new Map();
 const client=config=>({
  profiles:async()=>({sequence:sessions.length,sessions:structuredClone(sessions)}),
  acquireProfile:async req=>{if(acquired++)return null;const p={id:'profile_normal_12345678',deviceId:'device_fixture',profileSequence:2,createRequestId:req.requestId,attempts:0};sessions.push(p);return structuredClone(p);},
  claimNext:async req=>{const p=sessions.find(s=>s.id===req.sessionId);const id=p.retryHoldUntil?p.retryJobId:'cv_normal';const job=id&&!running.has(id)?{id,attempt:1,sessionId:p.id,phase:'preparing'}:null;if(job)running.set(id,job);return {job,session:structuredClone(p)};},
  getJob:async id=>({...running.get(id),reclaimable:false}),
  cleanupProfile:async()=>assert.fail('must not clean retained or active session'),
 });
 const pool=new ProfilePool({root,connection:{baseUrl:'https://canvas.example',token:'fixture',deviceId:'device_fixture',runtime:'electron'},safeStorage:{isEncryptionAvailable:()=>false},scheduler,client,capacity:1,enabled:()=>true,pages:{close:async id=>closed.push(id),clear:async()=>assert.fail('original storage cleared')},run:async({job})=>{started.push(job.id);await new Promise(resolve=>{if(job.id==='cv_normal')releaseNormal=resolve;else releaseRetry=resolve;});}});
 const original=await pool.profiles.create('electron',sessions[0].id);
 await pool.tick();await until(()=>started.includes('cv_normal'));
 assert.ok(closed.includes(sessions[0].id));assert.equal(sessions.length,2,'retention does not occupy active capacity');
 sessions[0].retryJobId='cv_retry';await pool.tick();assert.deepEqual(started,['cv_normal'],'retry exceeded configured execution capacity');
 releaseNormal();await until(()=>pool.activeCount===0);
 await pool.tick();await until(()=>started.includes('cv_retry'));
 const kept=await pool.profiles.load(sessions[0].id);assert.equal(kept.fingerprintSeed,original.fingerprintSeed);assert.equal(kept.id,original.id);assert.equal(kept.runtime,original.runtime);assert.equal(kept.createdAt,original.createdAt);assert.equal(kept.cleared,false);
 releaseRetry();await until(()=>pool.activeCount===0);assert.deepEqual(started,['cv_normal','cv_retry']);
});

test('并发启动与设置共用一次初始化，不覆盖已确认的配置数量',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-pool-init-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 let release,reads=0;const ready=new Promise(resolve=>{release=resolve;});
 const pool=new ProfilePool({root,connection:{baseUrl:'https://canvas.example',token:'fixture',deviceId:'device_fixture',runtime:'electron'},safeStorage:{isEncryptionAvailable:()=>false},scheduler,client:()=>({profiles:async()=>{reads++;await ready;return {sequence:0,sessions:[]};}}),enabled:()=>false,pages:{},run:async()=>{}});
 const initializing=pool.initialize(),setting=pool.setCapacity(2);assert.equal(pool.unsettled,true);release();await Promise.all([initializing,setting]);
 assert.equal(reads,1);assert.equal(pool.capacity,2);assert.equal(pool.state.capacity,2);assert.equal(JSON.parse(await fs.readFile(path.join(root,'pool.json'),'utf8')).capacity,2);assert.equal(pool.unsettled,false);
});

test('清理已确认而本机登记尚未移除时重启，只收束原配置',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-pool-clean-restart-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const session={id:'profile_restart_12345678',profileSequence:1,attempts:2,retired:true,closed:true};
 const pool=new ProfilePool({root,connection:{baseUrl:'https://canvas.example',token:'fixture',deviceId:'device_fixture',runtime:'electron'},safeStorage:{isEncryptionAvailable:()=>false},scheduler,client:()=>({profiles:async()=>({sequence:1,sessions:[session]})}),enabled:()=>false,pages:{},run:async()=>{throw Error('must_not_generate');}});
 const profile=await pool.profiles.create('electron',session.id);profile.cleared=true;
 await writeJson(pool.profiles.file(profile.id),profile);
 await writeJson(path.join(root,'pool.json'),{schemaVersion:1,deviceId:'device_fixture',sequence:1,capacity:2,sessions:{[session.id]:{...session,closed:false}}});
 await pool.tick();assert.deepEqual(pool.state.sessions,{});assert.equal(pool.activeCount,0);assert.equal(pool.unsettled,false);
 assert.equal((await pool.profiles.load(session.id)).fingerprintSeed,profile.fingerprintSeed);
});

test('每份配置两次后换独立配置，旧任务继续回传后才清理且不迁移其他项',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-pool-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const queue=Array.from({length:6},(_,i)=>({id:'cv_'+i,attempt:1,phase:'preparing',reclaimable:false}));
 const sessions=[],jobs=new Map(),holds=new Map(),started=[],cleared=[];let sequence=0;
 const client=config=>({
  profiles:async()=>({sequence,sessions:structuredClone(sessions)}),
  acquireProfile:async req=>{
   const replay=sessions.find(p=>p.createRequestId===req.requestId);if(replay)return structuredClone(replay);
   if(!queue.length)return null;
   assert.equal(req.sequence,sequence+1);sequence++;
   const profile={id:'profile_fixture_'+String(sequence).padStart(16,'0'),deviceId:'device_fixture',profileSequence:sequence,createRequestId:req.requestId,attempts:0,retired:false,closed:false};sessions.push(profile);return structuredClone(profile);
  },
  claimNext:async req=>{
   const profile=sessions.find(p=>p.id===req.sessionId),bound=[...jobs.values()].filter(j=>j.sessionId===profile.id);
   let next=null;
   if(bound.length<2&&!profile.retired&&queue.length){next={...queue.shift(),sessionId:profile.id};jobs.set(next.id,next);}
   return {job:next?structuredClone(next):null,session:structuredClone(profile)};
  },
  getJob:async id=>structuredClone(jobs.get(id)),
  cleanupProfile:async(id,confirm)=>{
   const p=sessions.find(p=>p.id===id),allowed=p.retired&&[...jobs.values()].filter(j=>j.sessionId===id).every(j=>j.reclaimable);
   if(allowed&&confirm)p.closed=true;
   return {sessionId:id,allowed,closed:p.closed};
  },
 });
 const pool=new ProfilePool({root,connection:{baseUrl:'https://canvas.example',token:'fixture',deviceId:'device_fixture',runtime:'electron'},safeStorage:{isEncryptionAvailable:()=>false},scheduler,client,enabled:()=>true,capacity:2,
  pages:{close:async()=>{},clear:async p=>{assert.ok([...jobs.values()].filter(j=>j.sessionId===p.id).every(j=>j.reclaimable));cleared.push(p.id);}},
  run:async({job,registry})=>{
   started.push({...job});await registry.submitted(job);
   const p=sessions.find(p=>p.id===job.sessionId);p.attempts++;p.retired=p.attempts>=2;
   await new Promise(resolve=>holds.set(job.id,resolve));
   Object.assign(jobs.get(job.id),{phase:'done',reclaimable:true});await registry.release(jobs.get(job.id));
  },
 });
 await pool.tick();await until(()=>holds.size===4);
 assert.equal(started.length,4);assert.equal(new Set(started.map(j=>j.sessionId)).size,2);assert.equal(cleared.length,0);
 const first=sessions[0].id,second=sessions[1].id;
 for(const j of started.filter(j=>j.sessionId===first))holds.get(j.id)();
 await until(()=>pool.activeCount===2);
 await pool.tick();await until(()=>started.length===6&&holds.size===6);
 assert.deepEqual(cleared,[first]);assert.equal(started.length,6);assert.equal(sessions.length,3);
 assert.ok(started.slice(4).every(j=>j.sessionId!==first&&j.sessionId!==second));
 assert.ok([...jobs.values()].filter(j=>started.some(old=>old.id===j.id&&old.sessionId===second)).every(j=>j.sessionId===second&&!j.reclaimable));
 for(const [id,resolve]of holds)if(!jobs.get(id).reclaimable)resolve();
 await until(()=>pool.activeCount===0);
 await pool.tick();assert.equal(cleared.length,3);assert.equal(pool.state.intent,undefined);
 const records=await pool.profiles.list();assert.equal(new Set(records.map(p=>p.fingerprintSeed)).size,3);assert.ok(records.every(p=>p.cleared&&Object.keys(p.submissions).length===2));
});

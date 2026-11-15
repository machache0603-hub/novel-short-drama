'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {setImmediate:turn}=require('node:timers/promises');
const {createJobState,createPersistence}=require('./worker-runtime.js');
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function clock(){
  let now=0,next=0;const timers=new Map();
  return{now:()=>now,setTimer:(fn,ms)=>{const id=++next;timers.set(id,{at:now+ms,fn});return id;},clearTimer:id=>timers.delete(id),
    async advance(ms){const end=now+ms;for(;;){const due=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;timers.delete(due[0]);due[1].fn();await turn();}now=end;await turn();},
  };
}
const job={id:'cv_runtime',attempt:1,phase:'preparing'};
const event=n=>({phase:'preparing',checkpoint:{schemaVersion:1,jobId:job.id,attempt:1,references:Array.from({length:n},(_,i)=>({assetId:'asset-'+i,referenceIndex:i,phase:'intent'}))}});

test('task status shares in-flight calls, caches for 2 seconds and notices a stop before another dispatch',async()=>{
  const time=clock(),first=deferred();let calls=0,stop=false,noticed=0;
  const state=createJobState({job,...time,getJob:async()=>{calls++;if(calls===1)await first.promise;return{...job,phase:stop?'stopped':'preparing'};},onStopped:()=>noticed++});
  const reads=[state.guard(),state.guard(),state.get()];await turn();assert.equal(calls,1);first.resolve();await Promise.all(reads);
  await state.guard();assert.equal(calls,1);await time.advance(1999);assert.equal(calls,1);
  stop=true;await time.advance(1);assert.equal(calls,2);assert.equal(noticed,1);
  assert.throws(()=>state.local(),{reason:'stopped'});await assert.rejects(state.guard(),{reason:'stopped'});await state.close();
});

test('generating queries every 5 seconds and stays alive without guard traffic',async()=>{
  const time=clock();let calls=0;
  const state=createJobState({job:{...job,phase:'generating'},...time,getJob:async()=>{calls++;return{...job,phase:'generating'};}});
  await state.guard();await time.advance(19999);assert.equal(calls,4);
  await time.advance(1);assert.equal(calls,5);await time.advance(20000);assert.equal(calls,9);
  await state.close();await time.advance(20000);assert.equal(calls,9);
});

test('paused tasks query once a second and do not pass the guard until explicit continuation',async()=>{
  const time=clock();let paused=true,calls=0,continued=false;
  const state=createJobState({job,...time,sleep:ms=>new Promise(resolve=>time.setTimer(resolve,ms)),getJob:async()=>{calls++;return{...job,paused};}});
  const guarded=state.guard().then(()=>{continued=true;});await turn();assert.equal(continued,false);
  await time.advance(1000);assert.equal(continued,false);assert.equal(calls,2);
  paused=false;await time.advance(1000);await guarded;assert.equal(continued,true);assert.equal(calls,3);await state.close();
});

test('a cached good result cannot hide a failed refresh or restore a terminal task',async()=>{
  const time=clock();let offline=false;
  const state=createJobState({job,...time,getJob:async()=>{if(offline)throw Object.assign(Error('offline'),{reason:'transport_timeout'});return job;}});
  await state.guard();offline=true;await time.advance(2000);assert.throws(()=>state.local(),{reason:'transport_timeout'});await assert.rejects(state.guard(),{reason:'transport_timeout'});await state.close();
});

test('an intent waits for acknowledgement, later cumulative checkpoints replace queued reports and local writes remain ordered',async()=>{
  const first=deferred(),reported=[],writes=[];let active=0,maximum=0;
  const persistence=createPersistence({writeLocal:async value=>{active++;maximum=Math.max(maximum,active);await turn();writes.push(value.checkpoint.references.length);active--;},report:async value=>{reported.push(value.checkpoint.references.length);if(reported.length===1)await first.promise;}});
  let permitted=false;
  const initial=persistence.persist(event(1),{confirm:true}).then(()=>{permitted=true;});await turn();await turn();assert.equal(permitted,false);assert.deepEqual(writes,[1]);
  const next=persistence.persist(event(2),{confirm:true});await persistence.persist(event(3));
  assert.deepEqual(reported,[1]);assert.deepEqual(writes,[1,2,3]);assert.equal(maximum,1);
  first.resolve();await Promise.all([initial,next,persistence.flush()]);assert.deepEqual(reported,[1,3]);assert.equal(permitted,true);
  await persistence.persist(event(3),{confirm:true});assert.deepEqual(writes,[1,2,3]);assert.deepEqual(reported,[1,3]);await persistence.close();
});

test('report failures keep the durable checkpoint and prevent all later permit barriers',async()=>{
  const durable=[];let allowed=false;
  const persistence=createPersistence({writeLocal:async value=>durable.push(structuredClone(value)),report:async()=>{throw Object.assign(Error('offline'),{reason:'storage_unknown'});}});
  await assert.rejects(persistence.persist(event(1),{confirm:true}).then(()=>{allowed=true;}),{reason:'storage_unknown'});
  assert.equal(allowed,false);assert.equal(durable.length,1);await assert.rejects(persistence.persist(event(2),{confirm:true}),{reason:'storage_unknown'});assert.equal(durable.length,1);await persistence.close();
});

test('local failures never report an intent; closing stops queued reports while preserving local receipt bytes',async()=>{
  let reports=0;
  const broken=createPersistence({writeLocal:async()=>{throw Error('disk');},report:async()=>reports++});
  await assert.rejects(broken.persist(event(1),{confirm:true}),/disk/);assert.equal(reports,0);await broken.close();
  const time=clock(),local=[];
  const pending=createPersistence({...time,writeLocal:async value=>local.push(value),report:async()=>reports++});
  const value=event(1);await pending.persist(value);value.checkpoint.references[0].assetId='changed';
  await pending.close();await time.advance(1000);assert.equal(reports,0);assert.equal(local[0].checkpoint.references[0].assetId,'asset-0');
});

test('parallel paused guards and the background reader share one result per second',async()=>{
  const time=clock();let paused=true,calls=0,passed=0;
  const state=createJobState({job,...time,sleep:ms=>new Promise(resolve=>time.setTimer(resolve,ms)),getJob:async()=>{calls++;return{...job,paused};}});
  const guards=Array.from({length:4},()=>state.guard().then(()=>passed++));
  await turn();assert.equal(calls,1);
  for(let second=1;second<=5;second++){await time.advance(1000);assert.equal(calls,second+1);assert.equal(passed,0);}
  paused=false;await time.advance(1000);await Promise.all(guards);assert.equal(calls,7);assert.equal(passed,4);await state.close();
});

test('a granted write still waits when a later background result confirms pause',async()=>{
  const time=clock();let paused=false,calls=0,dispatched=0;
  const state=createJobState({job,...time,sleep:ms=>new Promise(resolve=>time.setTimer(resolve,ms)),getJob:async()=>{calls++;return{...job,paused};}});
  await state.guard();paused=true;await time.advance(2000);assert.equal(calls,2);
  const write=Promise.resolve(state.local()).then(()=>dispatched++);await turn();assert.equal(dispatched,0);assert.equal(calls,2);
  await time.advance(1000);assert.equal(calls,3);assert.equal(dispatched,0);
  paused=false;await time.advance(1000);await write;assert.equal(calls,4);assert.equal(dispatched,1);await state.close();
});

test('stop during a local paused wait prevents dispatch and abort clears future reads',async()=>{
  const time=clock(),controller=new AbortController();let calls=0,stop=false,dispatched=0;
  const state=createJobState({job,...time,signal:controller.signal,sleep:ms=>new Promise(resolve=>time.setTimer(resolve,ms)),getJob:async()=>{calls++;return{...job,paused:true,phase:stop?'stopped':'preparing'};},onStopped:()=>controller.abort(Object.assign(Error('stopped'),{reason:'stopped'}))});
  await state.get();const write=Promise.resolve(state.local()).then(()=>dispatched++);const rejected=assert.rejects(write,{reason:'stopped'});
  await turn();stop=true;await time.advance(1000);await rejected;assert.equal(dispatched,0);assert.equal(calls,2);
  await time.advance(60000);assert.equal(calls,2);await state.close();
});

test('a slow status request spans refresh and keepalive timers without parallel reads',async()=>{
  const time=clock(),gate=deferred();let active=0,maximum=0,calls=0;
  const state=createJobState({job,...time,getJob:async()=>{calls++;active++;maximum=Math.max(maximum,active);if(calls===1)await gate.promise;active--;return job;}});
  const first=state.guard();await turn();await time.advance(21000);assert.equal(calls,1);assert.equal(maximum,1);
  gate.resolve();await first;await time.advance(2000);assert.equal(calls,2);assert.equal(maximum,1);await state.close();
});

test('status observation errors poison local checks instead of reusing a good cached value',async()=>{
  const time=clock();let fail=false;
  const state=createJobState({job,...time,getJob:async()=>job,onValue:()=>{if(fail)throw Object.assign(Error('observe'),{reason:'storage_unknown'});}});
  await state.guard();fail=true;await time.advance(2000);assert.throws(()=>state.local(),{reason:'storage_unknown'});await state.close();
});

test('confirmed JSON-equivalent checkpoints skip both local writes and events regardless of key order',async()=>{
  let writes=0,reports=0;
  const persistence=createPersistence({writeLocal:async()=>writes++,report:async()=>reports++});
  await persistence.persist(event(1),{confirm:true});
  await persistence.persist({checkpoint:{references:[{phase:'intent',referenceIndex:0,assetId:'asset-0'}],attempt:1,jobId:job.id,schemaVersion:1},phase:'preparing'},{confirm:true});
  assert.equal(writes,1);assert.equal(reports,1);await persistence.close();
});

test('a superseding checkpoint may advance a prior receipt while retaining the queued intent',async()=>{
  const first=deferred(),reports=[];
  const persistence=createPersistence({writeLocal:async()=>{},report:async value=>{reports.push(structuredClone(value));if(reports.length===1)await first.promise;}});
  const a=persistence.persist(event(1),{confirm:true});await turn();
  const b=persistence.persist(event(2),{confirm:true});
  const latest=event(3);latest.checkpoint.references[0].phase='uploaded';latest.checkpoint.references[0].uri='tos-cn-fixture/ack';
  await persistence.persist(latest);first.resolve();await Promise.all([a,b,persistence.flush()]);assert.deepEqual(reports.map(value=>value.checkpoint.references.length),[1,3]);await persistence.close();
});

test('non-cumulative queued state cannot acknowledge or permit a dropped intent',async()=>{
  const first=deferred();let reports=0,permitted=false;
  const persistence=createPersistence({writeLocal:async()=>{},report:async()=>{reports++;if(reports===1)await first.promise;}});
  const a=persistence.persist(event(1),{confirm:true});await turn();
  const b=persistence.persist(event(2),{confirm:true}).then(()=>{permitted=true;});const rejected=assert.rejects(b,{reason:'storage_unknown'});
  await persistence.persist(event(1));first.resolve();await a;await rejected;assert.equal(permitted,false);await assert.rejects(persistence.flush(),{reason:'storage_unknown'});await persistence.close();
});

test('closing during a local write keeps its bytes and never schedules a later report',async()=>{
  const time=clock(),gate=deferred();let writes=0,reports=0;
  const persistence=createPersistence({...time,writeLocal:async()=>{writes++;await gate.promise;},report:async()=>reports++});
  const saved=persistence.persist(event(1));await turn();const closed=persistence.close();gate.resolve();await Promise.all([saved,closed]);
  await time.advance(60000);assert.equal(writes,1);assert.equal(reports,0);await assert.rejects(persistence.persist(event(2)),{reason:'stopped'});
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const {createConnectionControl,createStopAndInstall,createStartFence}=require('../app/connection-control.cjs');
const {ConnectionHistory}=require('../app/connection-history.cjs');
const {Store,readJson,writeJson}=require('../app/storage.cjs');
const {preserveForUpdate}=require('../app/update-preservation.cjs');
const {createUpdateBarrier}=require('../app/update-barrier.cjs');
const {ProfilePool}=require('../app/profile-pool.cjs');
const scheduler=require('../../../packages/canvas-protocol/scheduler.js');
const connection={baseUrl:'https://fixture.invalid',deviceId:'original_device',token:'isolated-original-token',name:'原连接'};
const status=(extra={})=>({deviceId:connection.deviceId,state:'paused',pendingJobs:[],pendingJobCount:0,unsettledJobCount:0,canForget:true,...extra});
const response=(value=status())=>({ok:true,status:200,json:async()=>({code:0,data:value})});
const failure=code=>Object.assign(Error(code),{code});

test('device control uses only the original token and exact control routes; revoked remains inspectable',async()=>{
 const calls=[],control=createConnectionControl(connection,{version:'0.1.16',fetch:async(url,options)=>{calls.push({url,options});return response(status({state:'revoked'}));}});
 for(const action of ['inspect','stop','start','disconnect'])assert.equal((await control[action]()).state,'revoked');
 assert.deepEqual(calls.map(r=>r.url),['','/stop','/start','/disconnect'].map(s=>connection.baseUrl+'/api/canvas-video/connection'+s));
 for(const [i,row] of calls.entries()){assert.equal(row.options.headers.Authorization,'Bearer '+connection.token);assert.equal(row.options.credentials,'omit');assert.equal(row.options.redirect,'error');assert.equal(row.options.method,i?'POST':'GET');assert.equal(row.options.body,i?'{}':undefined);assert.equal(row.options.headers.Cookie,undefined);}
});
test('control classifies old servers and expired tokens, rejects wrong identity and raw errors',async()=>{
 for(const [http,code] of [[404,'connection_control_unavailable'],[405,'connection_control_unavailable'],[401,'connection_expired'],[403,'connection_expired']])await assert.rejects(createConnectionControl(connection,{fetch:async()=>({status:http})}).inspect(),{code});
 for(const value of [status({deviceId:'another_device'}),status({state:'unknown'}),status({unsettledJobCount:-1})])await assert.rejects(createConnectionControl(connection,{fetch:async()=>response(value)}).inspect(),{code:'connection_unavailable'});
 await assert.rejects(createConnectionControl(connection,{fetch:async()=>{throw Error('private_token_and_path');}}).stop(),error=>error.code==='connection_unavailable'&&!error.message.includes('private'));
});

function stopping(overrides={}){
 const calls=[];let frozen=false,release;
 const options={freeze:()=>{frozen=true;calls.push('freeze');},connections:async()=>[{connection,retained:false}],stop:async()=>{calls.push('stop');return status();},abort:async()=>calls.push('abort'),settle:async()=>calls.push('settle'),preserve:async()=>{calls.push('backup');return{verify:async()=>calls.push('readback')};},archive:async rows=>{calls.push('archive');assert.equal(rows.length,1);},install:async()=>{calls.push('install');return{phase:'installing'};},...overrides};
 return{run:createStopAndInstall(options),calls,get frozen(){return frozen;},set release(value){release=value;}};
}
test('explicit stop-install freezes first and waits for server fence, local settle and verified backup',async()=>{
 let release;const wait=new Promise(resolve=>{release=resolve;}),f=stopping({stop:async()=>{await wait;return status({unsettledJobCount:3,canForget:false});}});
 const first=f.run(),second=f.run();assert.equal(first,second);assert.equal(f.frozen,true);assert.deepEqual(f.calls,['freeze']);
 release();assert.deepEqual(await first,{phase:'installing'});assert.deepEqual(f.calls,['freeze','abort','settle','backup','readback','archive','install']);
});
test('network, active server work and failed backup never launch install or clear original records',async()=>{
 for(const options of [{stop:async()=>{throw failure('connection_unavailable');}},{stop:async()=>status({pendingJobs:[{id:'cv_original',attempt:1}]})},{stop:async()=>status({pendingJobCount:2})},{preserve:async()=>({verify:async()=>{throw Error('readback_failed');}})}]){const f=stopping(options);await assert.rejects(f.run());assert.equal(f.calls.includes('install'),false);assert.equal(f.calls.includes('archive'),false);}
});
test('only expired dormant credentials can be preserved without server stop; duplicate ownership is checked',async()=>{
 const f=stopping({connections:async()=>[{connection,retained:true}],stop:async()=>{throw failure('connection_expired');}});await f.run();assert.equal(f.calls.at(-1),'install');
 const current=stopping({stop:async()=>{throw failure('connection_expired');}});await assert.rejects(current.run(),{code:'connection_expired'});
 const mismatch=stopping({connections:async()=>[{connection,retained:true},{connection:{...connection,token:'other-original-token'},retained:true}]});await assert.rejects(mismatch.run(),{code:'connection_unknown'});assert.equal(mismatch.calls.includes('install'),false);
});
test('a held main or Chrome start must finish before maintenance stop and cannot unfreeze local claiming',async()=>{
 for(const runtime of ['main','chrome']){
  const fence=createStartFence();let server='paused',enabled=false,release,entered;const began=new Promise(r=>{entered=r;}),hold=new Promise(r=>{release=r;});
  const start=async()=>{entered();await hold;server='active';return status({state:'active'});};
  const pool=new ProfilePool({root:path.resolve(os.tmpdir(),'unused-start-fence'),connection,control:()=>({start}),startFence:fence});
  const pending=runtime==='chrome'?pool.startConnection():fence.run(async assertCurrent=>{await start();assertCurrent();enabled=true;});
  const rejected=assert.rejects(pending,{code:'update_installing'});await began;
  const maintenance=stopping({freeze:()=>{fence.freeze();enabled=false;},connections:async()=>{await fence.settle();return[{connection,retained:false}];},stop:async()=>{server='paused';return status();}});
  const installing=maintenance.run();await Promise.resolve();assert.equal(server,'paused');assert.equal(maintenance.calls.includes('install'),false);release();await rejected;await installing;
  assert.equal(server,'paused');assert.equal(enabled,false);assert.equal(fence.busy,false);assert.equal(maintenance.calls.at(-1),'install');
 }
});
test('current unknown claim requires an explicit device stop proof; unsafe catalog issues still block',async()=>{
 const config={...connection,scheduler:{claim:'unknown_original_claim',pending:{}}};let maintenanceStopped=false,issues=[];
 const barrier=createUpdateBarrier({freeze:()=>{},activity:()=>({}),collectSources:async()=>({issues,sources:[{maintenanceStopped,read:async()=>config,current:()=>config}]})});
 assert.equal((await barrier({allowPreservation:true})).code,'claim_unknown');maintenanceStopped=true;
 assert.equal((await barrier({allowPreservation:true})).code,'preserved_tasks');
 issues=[{code:'profile_intent_unknown',preservationSafe:true}];assert.equal((await barrier({allowPreservation:true})).code,'preserved_tasks');
 issues=[{code:'storage_unknown',preservationSafe:true}];assert.equal((await barrier({allowPreservation:true})).code,'storage_unknown');
});

async function archiveFixture(t,unknown=false){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-lifecycle-'));t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('mojian-lifecycle-'));await fs.rm(root,{recursive:true,force:true});});
 const encryption={isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from('fixture:'+v),decryptString:v=>v.toString().slice(8)};
 const history=new ConnectionHistory(path.join(root,'retained-connections-v1'),encryption),store=new Store(path.join(history.root,randomUUID()),encryption);
 const config={...connection,...(unknown?{scheduler:{claim:'unknown_original_claim',pending:{'cv_old:1':{id:'cv_old',attempt:1}}}}:{})};await store.saveConfig(config);
 const original=await fs.readFile(path.join(store.root,'connection.json'));
 const profile=path.join(root,'profile-pools',connection.deviceId,'profiles','records','original.json');await writeJson(profile,{fingerprintSeed:'original-unchanged',jobs:{'cv_old:1':{id:'cv_old',attempt:1}}});
 return{root,history,store,config,original,profile};
}
test('confirmed dormant records leave active history, are read back and expire only after seven days',async t=>{
 const f=await archiveFixture(t),at=100000;
 await f.history.sweep({inspect:async()=>status(),quiet:()=>true,localSafe:async()=>true,now:()=>at});
 assert.equal((await f.history.entries()).length,0);const [saved]=await f.history.recoveryEntries();assert.deepEqual(await fs.readFile(path.join(saved.root,'connection.json')),f.original);assert.equal((await readJson(path.join(saved.root,'archive.json'))).canForget,true);
 const backup=await preserveForUpdate(f.root);await backup.verify();assert.ok(backup.fileCount>=3);assert.equal((await readJson(f.profile)).fingerprintSeed,'original-unchanged');
 await f.history.sweep({inspect:async()=>status(),localSafe:async()=>true,quiet:()=>true,now:()=>at+7*86400000-1});assert.equal((await f.history.recoveryEntries()).length,1);
 await f.history.sweep({inspect:async()=>status(),localSafe:async()=>true,quiet:()=>true,now:()=>at+7*86400000});assert.equal((await f.history.recoveryEntries()).length,0);assert.equal((await readJson(f.profile)).fingerprintSeed,'original-unchanged');
});
test('expired archives that become active or acquire new local uncertainty are not deleted',async t=>{
 const f=await archiveFixture(t);await f.history.sweep({inspect:async()=>status(),quiet:()=>true,localSafe:async()=>true,now:()=>1});
 for(const [remote,safe] of [[status({state:'active',canForget:false}),true],[status(),false]]){await f.history.sweep({inspect:async()=>remote,quiet:()=>true,localSafe:async()=>safe,now:()=>8*86400000});assert.equal((await f.history.recoveryEntries()).length,1);}
});
test('unknown claim archives preserve encrypted identity, original profile and barrier coverage indefinitely',async t=>{
 const f=await archiveFixture(t,true),at=100000;
 await f.history.sweep({inspect:async()=>status({canForget:false}),quiet:()=>true,localSafe:async()=>false});assert.equal((await f.history.entries()).length,1);
 await f.history.sweep({inspect:async()=>status({canForget:false}),quiet:()=>true,localSafe:async()=>false,preserveUnknown:true,now:()=>at});
 const [saved]=await f.history.recoveryEntries();assert.deepEqual(await fs.readFile(path.join(saved.root,'connection.json')),f.original);assert.equal((await saved.config()).scheduler.claim,'unknown_original_claim');assert.equal((await readJson(path.join(saved.root,'archive.json'))).canForget,false);
 await f.history.sweep({quiet:()=>true,now:()=>at+365*86400000});assert.equal((await f.history.recoveryEntries()).length,1);
 const catalog=await f.history.sources({quiet:()=>true,client:()=>({getJob:()=>assert.fail('must not query or replay archived claim')}),poolSources:async()=>({sources:[],issues:[]})});
 const barrier=createUpdateBarrier({freeze:()=>{},activity:()=>({}),collectSources:async()=>catalog});assert.equal((await barrier({allowPreservation:true})).code,'preserved_tasks');
 const backup=await preserveForUpdate(f.root);await backup.verify();assert.equal((await readJson(f.profile)).fingerprintSeed,'original-unchanged');
});
test('in-flight or locally unresolved old records are never deleted on a canForget server response',async t=>{
 const f=await archiveFixture(t,true);let inspected=0;
 await f.history.sweep({inspect:async()=>{inspected++;return status();},quiet:()=>false,localSafe:async()=>false});assert.equal(inspected,0);assert.equal((await f.history.entries()).length,1);
 await f.history.sweep({inspect:async()=>status(),quiet:()=>true,localSafe:async()=>false,now:()=>1});const [saved]=await f.history.recoveryEntries();assert.equal((await readJson(path.join(saved.root,'archive.json'))).canForget,false);
 await f.history.sweep({quiet:()=>true,now:()=>8*86400000});assert.equal((await f.history.recoveryEntries()).length,1);
});
test('revocation stops owned pool execution before initialization without clearing a profile or replaying claim',async()=>{
 let aborted=0,closed=0,inspected=0,reported;const page={isDestroyed:()=>false,close:async()=>{closed++;}};
 const pool=new ProfilePool({root:path.resolve(os.tmpdir(),'unused-lifecycle-profile'),connection,control:()=>({inspect:async()=>{inspected++;return status({state:'revoked'});}}),safeStorage:{},scheduler,client:()=>assert.fail('no profiles, claim or cleanup after revocation'),pages:{close:async()=>{closed++;}},enabled:()=>true,onState:s=>{reported=s;}});
 pool.workers.set('original_session',{runner:{active:new Map([['one',{target:page}]]),abort:()=>{aborted++;}},heldTargets:new Map([['old',page]])});await pool.tick();assert.equal(inspected,1);assert.equal(aborted,1);assert.equal(closed,3);assert.equal(reported.connectionState,'revoked');assert.equal(pool.state,null);
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {Store,writeJson}=require('../app/storage.cjs');
const {ConnectionHistory}=require('../app/connection-history.cjs');
const {parsePairing,pairingFailure,replacePairing}=require('../app/pairing.cjs');
const {createUpdateBarrier}=require('../app/update-barrier.cjs');
const scheduler=require('../../../packages/canvas-protocol/scheduler.js');
const input={baseUrl:'https://old.example',name:'新连接',code:JSON.stringify({site:'https://new.example',code:'1.fixture-once'})};

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-pairing-test-'));
 t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('mojian-pairing-test-'));await fs.rm(root,{recursive:true,force:true});});
 const encryption={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from('isolated-encrypted:'+value),decryptString:value=>value.toString().slice('isolated-encrypted:'.length)};
 const store=new Store(path.join(root,'executor-v1'),encryption),history=new ConnectionHistory(path.join(root,'retained-connections-v1'),encryption);
 const old={baseUrl:'https://old.example',deviceId:'old_device',token:'old-private',name:'原连接',scheduler:{sessionId:'original_session_12345678',workerId:'original_worker_12345678',claim:'unknown_original_claim',pending:{'cv_original:1':{id:'cv_original',attempt:1,sessionId:'original_session_12345678'}}}};
 await store.saveConfig(old);let current=await store.config();const calls=[];
 const registry=scheduler.createRegistry({read:()=>store.config(),write:async value=>{await store.saveConfig(value);current=value;}});
 return{root,store,history,calls,get current(){return current;},options(extra={}){return{input,activity:()=>({unsettled:true}),current:()=>current,pair:async request=>{calls.push({kind:'pair',...request});return{deviceId:'new_device',token:'new-private'};},preserve:value=>history.preserve(store,value),replace:async({baseUrl,name,token,deviceId})=>{calls.push({kind:'replace'});await registry.change(value=>{for(const key of Object.keys(value))delete value[key];Object.assign(value,{baseUrl,name,token,deviceId,scheduler:{sessionId:'new_session_1234567890',workerId:'new_worker_1234567890',pending:{}}});});},...extra};}};
}

test('pairing accepts the website JSON packet or its raw code and rejects the local Chrome bridge packet',()=>{
 assert.deepEqual(parsePairing(input),{baseUrl:'https://new.example',name:'新连接',code:'1.fixture-once'});
 assert.equal(parsePairing({...input,code:' 1.fixture-once '}).baseUrl,'https://old.example');
 for(const code of ['{}','null','[]','{"site":12,"code":"fixture"}','{"site":"https://private.example/path","code":"fixture"}'])assert.throws(()=>parsePairing({...input,code}),/invalid_pairing/);
 assert.throws(()=>parsePairing({...input,code:JSON.stringify({protocol:'mojian-local-chrome-v1',token:'private'})}),/wrong_bridge_code/);
});

test('manual new pairing retains the exact encrypted original connection, unknown claim and checkpoint after restart',async t=>{
 const f=await fixture(t),before=await fs.readFile(path.join(f.store.root,'connection.json'));
 const job={id:'cv_original',attempt:1},checkpoint={schemaVersion:1,jobId:job.id,attempt:1,stage:'workspace_ready',submission:'none',references:[{phase:'intent'}]};
 await f.store.saveCheckpoint(job,checkpoint);
 const originalProfile=path.join(f.root,'profile-pools/old_device/profiles/records/original.json');await writeJson(originalProfile,{fingerprintSeed:'fixed-private-seed',jobs:{'cv_original:1':job}});const profileBytes=await fs.readFile(originalProfile);
 await replacePairing(f.options());
 const entries=await new ConnectionHistory(f.history.root,f.history.safeStorage).entries();assert.equal(entries.length,1);
 assert.deepEqual(await fs.readFile(path.join(entries[0].root,'connection.json')),before);
 const archived=await entries[0].config();assert.equal(archived.token,'old-private');assert.equal(archived.scheduler.claim,'unknown_original_claim');assert.equal(archived.scheduler.pending['cv_original:1'].id,'cv_original');
 const current=await f.store.config();assert.equal(current.deviceId,'new_device');assert.equal(current.token,'new-private');assert.deepEqual(current.scheduler.pending,{});assert.equal(current.scheduler.claim,undefined);assert.equal(current.pendingJob,undefined);
 assert.deepEqual(await f.store.checkpoint(job),checkpoint);assert.deepEqual(await fs.readFile(originalProfile),profileBytes);
 assert.deepEqual(f.calls.map(x=>x.kind),['pair','replace']);assert.equal(f.calls[0].baseUrl,'https://new.example');assert.equal(JSON.stringify(f.calls).includes('old-private'),false);
 assert.equal(JSON.stringify(current).includes('fixture-once'),false);assert.equal(JSON.stringify(archived).includes('fixture-once'),false);
});

test('old revoked credentials and pending jobs remain update blockers and use only their original website and identity',async t=>{
 const f=await fixture(t);await replacePairing(f.options());let reads=0,pools=0;
 const result=await createUpdateBarrier({freeze:()=>{},activity:()=>({}),collectSources:()=>f.history.sources({client:connection=>{assert.equal(connection.baseUrl,'https://old.example');assert.equal(connection.deviceId,'old_device');assert.equal(connection.token,'old-private');return{getJob:async()=>{reads++;throw Object.assign(Error('session_unavailable'),{diagnostic:{httpStatus:401}});}};},poolSources:async connection=>{pools++;assert.equal(connection.deviceId,'old_device');return{sources:[],issues:[{code:'state_unknown',runtime:'electron',connectionName:connection.name}]};}})})();
 assert.ok(result);assert.ok(result.blockers.some(x=>x.code==='claim_unknown'));assert.ok(result.blockers.some(x=>x.jobId==='cv_original'&&x.code==='state_unknown'));assert.equal(reads,1);assert.equal(pools,1);assert.equal(JSON.stringify(result).includes('private'),false);assert.equal(JSON.stringify(result).includes(f.root),false);
});

test('real execution, claim, config operations and updating block pairing before using the one-time code',async t=>{
 const f=await fixture(t);
 for(const[field,reason]of [['active','task_active'],['claimInFlight','claim_in_flight'],['maintenanceInFlight','profile_checking'],['updating','update_installing']])await assert.rejects(replacePairing(f.options({activity:()=>({[field]:true})})),new RegExp(reason));
 assert.equal(f.calls.length,0);assert.equal((await f.history.entries()).length,0);assert.equal((await f.store.config()).deviceId,'old_device');
});

test('network rejection and expired codes preserve the input connection without writing history or replacing it',async t=>{
 const f=await fixture(t),before=await fs.readFile(path.join(f.store.root,'connection.json'));
 for(const reason of ['session_unavailable','transport_timeout','worker_error'])await assert.rejects(replacePairing(f.options({pair:async()=>{throw Object.assign(Error(reason),{reason});}})),new RegExp(reason));
 assert.deepEqual(await fs.readFile(path.join(f.store.root,'connection.json')),before);assert.equal((await f.history.entries()).length,0);assert.equal(f.calls.length,0);
});

test('a late operation or failed durable preservation cannot replace the original connection',async t=>{
 const f=await fixture(t);let checks=0;
 await assert.rejects(replacePairing(f.options({activity:()=>({active:++checks>1})})),/task_active/);assert.equal((await f.history.entries()).length,0);
 await assert.rejects(replacePairing(f.options({preserve:async()=>{throw Error('local_storage_unavailable');}})),/local_storage_unavailable/);
 assert.equal((await f.store.config()).deviceId,'old_device');assert.equal(f.calls.filter(x=>x.kind==='replace').length,0);
});

test('changed original registration and damaged history are retained as unknown instead of overwriting data',async t=>{
 const f=await fixture(t),old=f.current;await f.store.saveConfig({...old,scheduler:{...old.scheduler,claim:'a_different_original_claim'}});
 await assert.rejects(f.history.preserve(f.store,old),/pairing_state_changed/);
 await fs.mkdir(f.history.root,{recursive:true});await fs.writeFile(path.join(f.history.root,'unrecognized.json'),'private corrupt data');
 const catalog=await f.history.sources({client:()=>assert.fail(),poolSources:()=>assert.fail()});assert.deepEqual(catalog.issues,[{code:'storage_unknown',runtime:'electron'}]);assert.equal(await fs.readFile(path.join(f.history.root,'unrecognized.json'),'utf8'),'private corrupt data');
});

test('pairing errors expose only closed safe messages without raw exceptions or credentials',()=>{
 assert.equal(pairingFailure(Object.assign(Error('raw-private'),{reason:'session_unavailable'})).error.code,'pairing_rejected');
 assert.equal(pairingFailure(Object.assign(Error('raw-private'),{reason:'transport_timeout'})).error.code,'transport_timeout');
 assert.equal(pairingFailure(Object.assign(Error('raw-private'),{reason:'worker_error'})).error.code,'pairing_unavailable');
 const failure=pairingFailure(Error('https://private.example/?token=secret'));assert.equal(failure.error.code,'pairing_failed');assert.equal(JSON.stringify(failure).includes('secret'),false);assert.equal(JSON.stringify(failure).includes('private'),false);
});

test('unreadable original credentials or owner identity cannot be discarded as an empty first connection',async t=>{
 const f=await fixture(t);
 for(const value of [{deviceId:'old_device',encryptedToken:'unreadable',token:''},{token:'',scheduler:{pending:{'cv_original:1':{id:'cv_original',attempt:1}}}},{token:'',scheduler:{claim:'unknown_claim'}}])await assert.rejects(f.history.preserve(f.store,value),/local_storage_unavailable/);
 assert.equal(await f.history.preserve(f.store,{token:'',scheduler:{pending:{}}}),false);assert.equal((await f.history.entries()).length,0);
});

test('a failed new connection commit still retains the original credential and all pending registrations',async t=>{
 const f=await fixture(t),before=await fs.readFile(path.join(f.store.root,'connection.json'));
 await assert.rejects(replacePairing(f.options({replace:async()=>{throw Error('local_storage_unavailable');}})),/local_storage_unavailable/);
 assert.deepEqual(await fs.readFile(path.join(f.store.root,'connection.json')),before);const entries=await f.history.entries();assert.equal(entries.length,1);assert.deepEqual(await fs.readFile(path.join(entries[0].root,'connection.json')),before);
});

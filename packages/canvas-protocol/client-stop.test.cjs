'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('./client.js');

test('stopping one task aborts its in-flight reference download without waiting for the transfer timeout', async () => {
  let calls = 0, receivedSignal, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const client = createClient({baseUrl:'http://127.0.0.1:1',fetch:async(_url,options)=>{
    calls++; receivedSignal=options.signal; entered();
    await new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
  }});
  const pending=client.reference('cv_fixture',1,{assetId:'as_fixture',kind:'image',mime:'image/png',size:12,sha256:'a'.repeat(64)});
  await ready; client.abort();
  await assert.rejects(pending,error=>error.reason==='transport_timeout');
  assert.equal(receivedSignal.aborted,true); assert.equal(calls,1);
});

test('task cancellation does not abort a different task or the maintenance client', async () => {
  const stopped=createClient({baseUrl:'http://127.0.0.1:1',fetch:async()=>{throw Error('unused');}});
  let alive=false;
  const other=createClient({baseUrl:'http://127.0.0.1:1',fetch:async(_url,options)=>{
    alive=!options.signal.aborted; return new Response(JSON.stringify({code:0,data:{id:'cv_other'}}));
  }});
  stopped.abort();assert.deepEqual(await other.getJob('cv_other',1),{id:'cv_other'});assert.equal(alive,true);
});

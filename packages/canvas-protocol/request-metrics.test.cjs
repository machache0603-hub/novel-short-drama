'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createClient} = require('./client.js');

test('request metrics count real requests and failures without recording private values', async () => {
  let calls = 0;
  const client = createClient({baseUrl:'http://127.0.0.1:1234',token:'secret-token',fetch:async () => {
    calls++;
    return new Response(JSON.stringify({code: calls === 4 ? 60015 : 0, data:{allowed:true}}),{status:calls === 4 ? 401 : 200});
  }});
  await client.getJob('job',1);
  await client.event('job',1,{prompt:'private-prompt'});
  await client.permit('job',1,'exec_intent');
  await assert.rejects(client.getJob('job',1));
  const metrics=client.requestMetrics('job',1);
  assert.equal(calls,4);
  assert.equal(metrics.getJob.count,2); assert.equal(metrics.getJob.failures,1);
  assert.equal(metrics.events.count,1); assert.equal(metrics.permit.count,1);
  for(const operation of Object.values(metrics)) for(const value of Object.values(operation)) assert.ok(Number.isSafeInteger(value)&&value>=0);
  assert.deepEqual(client.requestMetrics('job',2),{});
  metrics.getJob.count=99; assert.equal(client.requestMetrics('job',1).getJob.count,2);
  assert.doesNotMatch(JSON.stringify(metrics),/private|secret|127\.0|\/api\//);
});

test('reference diagnostic counts an invalid download without changing validation', async () => {
  const client = createClient({baseUrl:'http://127.0.0.1:1234',fetch:async()=>new Response('bad',{status:500})});
  const ref={assetId:'asset',kind:'image',size:3,sha256:'a'.repeat(64),mime:'image/png'};
  await assert.rejects(client.reference('job',1,ref),{reason:'reference_invalid'});
  assert.equal(client.requestMetrics('job',1).reference.count,1);
  assert.equal(client.requestMetrics('job',1).reference.failures,1);
});

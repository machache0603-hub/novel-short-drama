'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {executeTask}=require('../app/executor.cjs');
const {Store}=require('../app/storage.cjs');
const {createClient}=require('../../../packages/canvas-protocol/client.js');

test('EXE records real stopped-task checks locally without changing checkpoints or releasing unknown work',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-executor-request-metrics-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const job={id:'cv_metrics',attempt:1,sessionId:'session'};
  let requests=0;
  const api=createClient({baseUrl:'https://canvas.example',token:'private-token',fetch:async(_url,options)=>{
    assert.equal(options.method,'GET'); requests++;
    return new Response(JSON.stringify({code:0,data:{...job,phase:'stopped',reclaimable:false}}));
  }});
  await executeTask({job,api,active:{controller:new AbortController()},sessionId:job.sessionId,store:new Store(root),heldTargets:new Map(),publish(){},registry:{release:async()=>assert.fail('unknown work released')},createAccount:async()=>assert.fail('page opened')});
  const saved=JSON.parse(await fs.readFile(path.join(root,'request-diagnostics/cv_metrics-1.json'),'utf8'));
  assert.equal(requests,2); assert.equal(saved.requests.getJob.count,2); assert.equal(saved.requests.getJob.failures,0);
  assert.doesNotMatch(JSON.stringify(saved),/private-token|https:|prompt/);
  await assert.rejects(fs.access(path.join(root,'jobs/cv_metrics-1.json')),{code:'ENOENT'});
});

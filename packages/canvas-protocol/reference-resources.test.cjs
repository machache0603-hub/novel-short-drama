'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createResources,createSerialQueue,encodeBase64,MEMORY_BYTES,UPLOAD_LIMIT}=require('./reference-transfer.js');

test('原图内存预算有界、排队可取消且释放幂等',async()=>{
  assert.equal(MEMORY_BYTES,256*1024*1024);assert.equal(UPLOAD_LIMIT,11);
  const pool=createResources({memoryBytes:8}),a=await pool.takeBytes(5);
  let acquired=false;const pending=pool.takeBytes(4).then(release=>{acquired=true;return release;});
  await Promise.resolve();assert.equal(acquired,false);assert.equal(pool.state.bytes,5);
  const controller=new AbortController(),cancelled=pool.takeBytes(2,controller.signal);controller.abort();
  await assert.rejects(cancelled,{reason:'stopped'});
  a();a();const b=await pending;assert.equal(pool.state.bytes,4);b();assert.equal(pool.state.bytes,0);
});

test('所有任务共用上传上限，未知项复用原槽，等待者可在意图前退出',async()=>{
  const pool=createResources({uploadLimit:2});
  const a=await pool.takeUpload('original-a'),b=await pool.takeUpload('original-b');
  assert.equal(await pool.takeUpload('original-a'),a);assert.equal(pool.state.active,2);
  const controller=new AbortController(),waiting=pool.takeUpload('new-task',controller.signal);
  await Promise.resolve();assert.equal(pool.state.waitingUploads,1);assert.equal(pool.state.active,2);
  controller.abort();await assert.rejects(waiting,{reason:'stopped'});assert.equal(pool.state.active,2);
  a();b();assert.equal(pool.state.active,0);
});

test('Chrome 工作器重启只读恢复未知槽，原回执核对后才释放，新排队保留超时退出',async()=>{
  const pool=createResources({uploadLimit:1}),job={id:'cv_original',attempt:1,sessionId:'session'};
  const checkpoint={schemaVersion:1,jobId:job.id,attempt:1,references:[{assetId:'a',sha256:'a'.repeat(64),referenceIndex:0,phase:'intent'}]};
  const original=JSON.stringify(checkpoint);pool.restoreReferences(job,checkpoint);pool.restoreReferences(job,checkpoint);
  assert.equal(pool.state.active,1);assert.equal(JSON.stringify(checkpoint),original);
  const controller=new AbortController(),waiting=pool.takeUpload('new-job',controller.signal);
  controller.abort(new DOMException('fixture timeout','TimeoutError'));await assert.rejects(waiting,{reason:'transport_timeout'});
  pool.releaseTask(job);assert.equal(pool.state.active,0);const release=await pool.takeUpload('new-job');release();
  assert.throws(()=>pool.restoreReferences({...job,id:'other'},checkpoint),{reason:'storage_unknown'});
  assert.throws(()=>pool.restoreReferences(job,{...checkpoint,schemaVersion:2}),{reason:'storage_unknown'});
});

test('检查点、journal 和上报使用同一失败封闭串行队列',async()=>{
  const queue=createSerialQueue(),events=[];
  await Promise.all([0,1,2].map(i=>queue(async()=>{events.push('begin'+i);await new Promise(r=>setTimeout(r,3-i));events.push('end'+i);})));
  assert.deepEqual(events,['begin0','end0','begin1','end1','begin2','end2']);
  await assert.rejects(queue(()=>{throw Error('disk');}),/disk/);
  let wrote=false;await assert.rejects(queue(()=>{wrote=true;}),/disk/);assert.equal(wrote,false);
});

test('普通循环编码覆盖空串、尾部和 2MiB 边界，原字节不变',()=>{
  for(const size of [0,1,2,3,511,512,2*1024*1024+1]){
    const bytes=Buffer.alloc(size);for(let i=0;i<size;i++)bytes[i]=i%251;
    assert.equal(encodeBase64(bytes),bytes.toString('base64'));
  }
});

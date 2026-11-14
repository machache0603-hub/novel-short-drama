'use strict';
const assert=require('node:assert/strict');
const delayFor=index=>900+(10-index)*30;
function report({runtime,baseline,fixtures,job,reads,readTimes,nativeUploads,registrations,events,permits,peakUploads,directory}){
  assert.equal(job.phase,'done');assert.equal(fixtures.length,11);
  assert.deepEqual([...reads].sort(),fixtures.map(value=>value.reference.assetId).sort());assert.equal(reads.length,11);assert.equal(nativeUploads.length,11);assert.equal(registrations.length,11);
  const invocations=[...nativeUploads].sort((a,b)=>a.invocation-b.invocation);
  assert.deepEqual(invocations.map(value=>value.index),fixtures.map(value=>value.reference.referenceIndex));
  for(const value of nativeUploads){const ref=fixtures[value.index].reference;assert.equal(value.sha256,ref.sha256);assert.equal(value.size,ref.size);assert.ok(permits.has(job.id+':reference:'+ref.assetId));
    assert.ok(events.some(event=>event.observedAt<=value.at&&event.checkpoint?.references?.[value.index]?.phase==='intent'),'意图必须在 SDK 派发前持久化');}
  assert.deepEqual(registrations.map(value=>value.resource.resource_type),[4,...Array(10).fill(2)]);
  assert.deepEqual(job.checkpoint.references.map(value=>[value.assetId,value.sha256,value.referenceIndex,value.phase]),fixtures.map(({reference:ref})=>[ref.assetId,ref.sha256,ref.referenceIndex,'registered']));
  const timings=new Map();for(const event of events)for(const value of event.diagnostic?.referenceTimings||[])timings.set(value.referenceIndex,{...timings.get(value.referenceIndex),...value});
  if(!baseline){assert.equal(timings.size,11);for(const value of timings.values())for(const field of ['downloadMs','pageTransferMs','pageValidationMs','sdkUploadMs'])assert.ok(Number.isSafeInteger(value[field])&&value[field]>=0,field);assert.ok(peakUploads>1,'新客户端必须重叠上传');}
  else assert.equal(peakUploads,1,'原版本串行基线应只存在一路 SDK 上传');
  const first=Math.min(...readTimes.map(value=>value.started)),last=Math.max(...nativeUploads.map(value=>value.completedAt));
  return {runtime,baseline,passed:true,referenceCount:11,images:10,videos:1,sameImageFilenames:true,referenceSpanMs:last-first,downloadSpanMs:Math.max(...readTimes.map(value=>value.completedAt))-first,sdkSpanMs:last-Math.min(...nativeUploads.map(value=>value.at)),peakUploads,maxInjectedSDKMs:1200,summedInjectedSDKMs:fixtures.reduce((sum,value)=>sum+delayFor(value.reference.referenceIndex),0),timings:[...timings.values()].sort((a,b)=>a.referenceIndex-b.referenceIndex),realUpload:false,realGeneration:false,productionBusinessRequests:0,directory};
}
module.exports={report,delayFor};

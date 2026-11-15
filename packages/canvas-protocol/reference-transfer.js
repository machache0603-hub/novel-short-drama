(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./references.js') : root.CanvasProtocolReferences);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasReferenceTransfer = api;
})(globalThis, function (references) {
  'use strict';
  const CHUNK = 2 * 1024 * 1024;
  const MEMORY_BYTES = 256 * 1024 * 1024, UPLOAD_LIMIT = 11;
  const stopped = () => Object.assign(Error('stopped'), { reason:'stopped' });
  function receiptFailure(error) {
    const diagnostic={stage:'reference_upload',...references.safeUploadDiagnostic({stage:'reference_upload',...error?.diagnostic})};
    diagnostic.failureSource ||= 'receipt_save';
    if(Number.isInteger(error?.diagnostic?.httpStatus)&&error.diagnostic.httpStatus>=100&&error.diagnostic.httpStatus<=599)diagnostic.httpStatus=error.diagnostic.httpStatus;
    if(Number.isSafeInteger(error?.diagnostic?.businessCode))diagnostic.businessCode=error.diagnostic.businessCode;
    return Object.assign(Error('storage_unknown'),{reason:'storage_unknown',diagnostic});
  }
  function createSerialQueue() {
    let pending=Promise.resolve();
    return operation => { const result=pending.then(operation); pending=result; pending.catch(()=>{}); return result; };
  }
  function createResources({ memoryBytes=MEMORY_BYTES, uploadLimit=UPLOAD_LIMIT }={}) {
    let bytes=0, active=0,wakeUploads=()=>{};
    const memory=[], uploads=[], held=new Map();
    const take = (queue, amount, fits, add, signal) => new Promise((resolve,reject) => {
      const item={amount,signal,resolve,reject};
      const abort=()=>{const index=queue.indexOf(item);if(index>=0)queue.splice(index,1);reject(signal?.reason?.name==='TimeoutError'?Object.assign(Error('transport_timeout'),{reason:'transport_timeout'}):stopped());pump();};
      const pump=()=>{
        while(queue.length&&fits(queue[0].amount)){
          const next=queue.shift();next.signal?.removeEventListener('abort',next.abort);
          if(next.signal?.aborted){next.reject(stopped());continue;}
          add(next.amount);let released=false;
          next.resolve(()=>{if(released)return;released=true;add(-next.amount);pump();});
        }
      };
      if(queue===uploads)wakeUploads=pump;
      item.abort=abort;queue.push(item);signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted)abort();else pump();
    });
    return {
      takeBytes(size,signal) {
        if(!Number.isSafeInteger(size)||size<1||size>memoryBytes)return Promise.reject(Object.assign(Error('reference_invalid'),{reason:'reference_invalid'}));
        return take(memory,size,n=>bytes+n<=memoryBytes,n=>{bytes+=n;},signal);
      },
      async takeUpload(key,signal) {
        if(held.has(key))return held.get(key);
        const pending=take(uploads,1,n=>active+n<=uploadLimit,n=>{active+=n;},signal).then(release=>{
          const done=()=>{held.delete(key);release();};held.set(key,done);return done;
        });
        held.set(key,pending);
        try{return await pending;}catch(error){held.delete(key);throw error;}
      },
      releaseUpload(key){const release=held.get(key);if(typeof release==='function')release();},
      releaseTask(job){const prefix=[job.sessionId||'',job.id,job.attempt].join(':')+':';for(const [key,release] of held)if(key.startsWith(prefix)&&typeof release==='function')release();},
      restoreReferences(job,checkpoint){
        if(!checkpoint?.references?.length)return;
        if(checkpoint.schemaVersion!==1||checkpoint.jobId!==job.id||checkpoint.attempt!==job.attempt||!Array.isArray(checkpoint.references)||checkpoint.references.length>11)throw Object.assign(Error('storage_unknown'),{reason:'storage_unknown'});
        for(const [index,ref] of checkpoint.references.entries()){
          if(ref.referenceIndex!==index||typeof ref.assetId!=='string'||!/^[a-f0-9]{64}$/.test(ref.sha256||'')||!['intent','uploaded','register_intent','registered'].includes(ref.phase))throw Object.assign(Error('storage_unknown'),{reason:'storage_unknown'});
          if(ref.phase!=='intent')continue;
          const key=uploadKey(job,job.id+':'+job.attempt+':ref:'+index);if(held.has(key))continue;
          active++;let released=false;held.set(key,()=>{if(released)return;released=true;held.delete(key);active--;wakeUploads();});
        }
      },
      get state(){return{bytes,active,waitingBytes:memory.length,waitingUploads:uploads.length};},
    };
  }
  const resources=createResources();
  const clock=()=>globalThis.performance?.now()??Date.now();
  const elapsed=start=>Math.min(86400000,Math.max(0,Math.round(clock()-start)));
  const uploadKey=(job,requestId)=>[job.sessionId||'',job.id,job.attempt,requestId].join(':');
  function encodeBase64(bytes) {
    const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',out=new Uint8Array(Math.ceil(bytes.length/3)*4);
    for(let from=0,to=0;from<bytes.length;from+=3){
      const a=bytes[from],b=bytes[from+1]||0,c=bytes[from+2]||0;
      out[to++]=alphabet.charCodeAt(a>>>2);out[to++]=alphabet.charCodeAt(((a&3)<<4)|(b>>>4));
      out[to++]=from+1<bytes.length?alphabet.charCodeAt(((b&15)<<2)|(c>>>6)):61;
      out[to++]=from+2<bytes.length?alphabet.charCodeAt(c&63):61;
    }
    return new TextDecoder().decode(out);
  }
  // Only bounded file chunks cross MAIN; website credentials stay in this worker.
  async function uploadReference({ worker, job, reference, requestId, page, authorize, dispatched, record, observe, signal, cache, reuse, pool=resources, guard = async () => {}, guardLocal=guard }) {
    const timing={assetId:reference.assetId,sha256:reference.sha256,referenceIndex:reference.referenceIndex,bytes:reference.size};
    let releaseBytes,releaseUpload,bytes,started=false,verified=false;
    const checked = async (action, input = {}) => {
      const result = await page(action, { requestId, reference, ...input });
      if (!result?.ok) {if(result?.diagnostic&&observe)result.diagnostic=await observe(result.diagnostic);throw Object.assign(Error(result?.reason || 'reference_upload_unavailable'), { reason: result?.reason || 'reference_upload_unavailable', diagnostic:result?.diagnostic });}
      return result;
    };
    try {
    // 同一豆包会话已上传并登记过同一内容：只按原流程持久意图并取得许可，不再下载或上传字节。
    // 复用记录读取或校验失败时只回退为正常上传，不影响任务。
    let receipt;
    if (reuse) {
      try {
        const reused = await reuse(reference);
        if (reused) receipt = references.validateReceipt({ ...reused, assetId:reference.assetId, sha256:reference.sha256, referenceIndex:reference.referenceIndex, phase:undefined, resourceId:undefined }, reference);
      } catch { receipt = undefined; }
    }
    if (receipt) {
      await guard();
      const reserve=waitingSignal=>pool.takeUpload(uploadKey(job,requestId),waitingSignal&&signal?AbortSignal.any([waitingSignal,signal]):waitingSignal||signal);
      releaseUpload=await authorize(reserve);
      if(typeof releaseUpload!=='function')releaseUpload=await reserve();
      // 复用不调用豆包上传，立即归还上传槽，不留未知上传句柄。
      releaseUpload?.();releaseUpload=undefined;
      started=true;dispatched?.();
      if (record) { try { await record(receipt); } catch (error) { throw receiptFailure(error); } }
      verified=true;timing.reused=true;
      await guard();
      return receipt;
    }
    await guard(); await checked('ready', { kind: reference.kind });
    releaseBytes=await pool.takeBytes(reference.size,signal);await guard();
    let began=clock();
    // 本机内容缓存按 SHA256 命中即读取本地副本，未命中时下载一次并写入；两者都已核对大小与 SHA256。
    try{bytes=cache?await cache.read(reference,downloadSignal=>worker.reference(job.id, job.attempt, reference, downloadSignal),{signal}):await worker.reference(job.id, job.attempt, reference);}finally{timing.downloadMs=elapsed(began);}
    began=clock();
    await guard(); await checked('begin', { recoveryRevision:job.referenceRecovery || 0 });
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      await checked('append', { offset, data: encodeBase64(bytes.subarray(offset, offset + CHUNK)) });
    }
    bytes=undefined;releaseBytes();releaseBytes=undefined;timing.pageTransferMs=elapsed(began);
    const prepared = await checked('prepare');
    if(Number.isSafeInteger(prepared.validationMs))timing.pageValidationMs=prepared.validationMs;
    if (prepared.phase !== 'prepared') throw Object.assign(Error('reference_upload_unavailable'), { reason: 'reference_upload_unavailable' });
    await guard();
    const reserve=waitingSignal=>pool.takeUpload(uploadKey(job,requestId),waitingSignal&&signal?AbortSignal.any([waitingSignal,signal]):waitingSignal||signal);
    releaseUpload=await authorize(reserve);
    // 旧核心不接受资源预留回调时，仍在许可后、派发前取得本机上传槽。
    if(typeof releaseUpload!=='function')releaseUpload=await reserve();
    await guardLocal();began=clock();started=true;
    let result;
    try{
      if(dispatched){
        const accepted=await checked('dispatch');
        if(!['uploading','uploaded'].includes(accepted.phase))throw Object.assign(Error('reference_upload_unknown'),{reason:'reference_upload_unknown'});
        dispatched();
        result=accepted.phase==='uploaded'?accepted:await checked('wait');
      }else result=await checked('start');
    }finally{timing.sdkUploadMs=elapsed(began);}
    if (result.phase !== 'uploaded' || !result.receipt) throw Object.assign(Error('reference_upload_unknown'), { reason: 'reference_upload_unknown' });
    // Journal the verified acknowledgement before a later guard/network read
    // can fail. It remains bound to this original task, session and workspace.
    if (record) {
      const receipt = references.validateReceipt(result.receipt, reference);
      try { await record(receipt); } catch (error) { throw receiptFailure(error); }
    }
    verified=true;
    if(result.diagnostic&&observe)await observe(result.diagnostic);
    await guard();
    return result.receipt;
    } finally {
      bytes=undefined;releaseBytes?.();
      // 未知上传保留槽和原句柄；继续时复用同一槽，不追加上传。
      if(!started||verified)releaseUpload?.();
      if(observe&&!timing.reused&&Object.keys(timing).length>4)await observe({stage:'reference_upload',referenceTimings:[timing]});
    }
  }
  async function recoverReference({ job, reference, requestId, page, read, record, observe, signal, pool=resources, guard = async () => {} }) {
    await guard();
    let receipt;
    try { receipt = await read?.(); } catch { throw Object.assign(Error('storage_unknown'), { reason:'storage_unknown' }); }
    if (receipt) { references.validateReceipt(receipt, reference);pool.releaseUpload(uploadKey(job,requestId)); await guard(); return receipt; }
    const release=await pool.takeUpload(uploadKey(job,requestId),signal);
    const result = await page('recover', { requestId, reference, recoveryRevision:job.referenceRecovery || 0 });
    if (!result?.ok || result.phase !== 'uploaded' || !result.receipt) {if(result?.diagnostic&&observe)result.diagnostic=await observe(result.diagnostic);throw Object.assign(Error('reference_upload_unknown'), { reason:'reference_upload_unknown', diagnostic:result?.diagnostic || { stage:'reference_upload', referenceIndex:reference.referenceIndex, uploadState:'receipt_unavailable' } });}
    receipt = references.validateReceipt(result.receipt, reference);
    try { await record?.(receipt); } catch (error) { throw receiptFailure(error); }
    release();
    if(result.diagnostic&&observe)await observe(result.diagnostic);
    await guard(); return receipt;
  }
  return { uploadReference, recoverReference, CHUNK, MEMORY_BYTES, UPLOAD_LIMIT, createResources, createSerialQueue, resources, encodeBase64 };
});

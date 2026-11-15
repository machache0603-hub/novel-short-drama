'use strict';
const { pendingJobs } = require('./storage.cjs');
const { createHash } = require('node:crypto');

const safeText = value => typeof value==='string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,160) : '';
const terminal = new Set(['done','failed','stopped']);
const phases = new Set(['queued','preparing','submitting','accepted','generating','downloading','saving','review','attention',...terminal]);
const identity = value => JSON.stringify({token:value?.token,baseUrl:value?.baseUrl,deviceId:value?.deviceId,sessionId:value?.scheduler?.sessionId,workerId:value?.scheduler?.workerId,claim:value?.scheduler?.claim,pending:pendingJobs(value)});
const connectionIdentity=value=>JSON.stringify({token:value?.token,baseUrl:value?.baseUrl,deviceId:value?.deviceId,sessionId:value?.scheduler?.sessionId,workerId:value?.scheduler?.workerId});
const unsubmittedUpload = (cp,job) => cp?.schemaVersion===1 && cp.jobId===job.id && cp.attempt===job.attempt && cp.stage==='workspace_ready' && cp.submission==='none' && !cp.itemId && !cp.requestId && !cp.taskIds?.canvas_id && !cp.taskIds?.canvas_sub_id;

// Pending records are not in-flight claims. Inspect each original connection;
// they need not be removed from the durable registry before a safe upgrade.
function createUpdateBarrier({ freeze, activity, readConnection, currentConnection, getJob, collectSources, timeoutMs=45000 }) {
  const blocked = (code,blockers=[]) => {
    if(code==='task_active'&&!blockers.length)blockers=(activity().jobs||[]).filter(j=>/^[A-Za-z0-9_-]{1,128}$/.test(j?.jobId||'')&&Number.isSafeInteger(j.attempt)&&j.attempt>0).map(j=>({code,jobId:j.jobId,attempt:j.attempt,title:safeText(j.title),runtime:['electron','chrome'].includes(j.runtime)?j.runtime:undefined,connectionName:safeText(j.connectionName)}));
    return{code,blockers:blockers.slice(0,100),blockerCount:blockers.length};
  };
  const busy = () => {
    const state = activity();
    if (state.active) return 'task_active';
    if (state.claimInFlight) return 'claim_in_flight';
    if (state.pairInFlight) return 'pairing_in_flight';
    if (state.maintenanceInFlight) return 'profile_checking';
    return null;
  };
  return async function installBlocker({ allowPreservation = false } = {}) {
    freeze();
    let expired=false,timer;
    const inspect=async()=>{
      let reason=busy();if(reason)return blocked(reason);
      let catalog;
      try{catalog=collectSources?await collectSources():{sources:[{read:readConnection,current:currentConnection,getJob}],issues:[]};}
      catch{return blocked('storage_unknown');}
      reason=busy();if(reason)return blocked(reason);
      if(!catalog||!Array.isArray(catalog.sources)||!Array.isArray(catalog.issues))return blocked('storage_unknown');
      const blockers=catalog.issues.filter(value=>!(allowPreservation&&value.preservationSafe&&value.code==='profile_intent_unknown')).map(value=>({code:['state_unknown','storage_unknown','connection_unknown','profile_intent_unknown'].includes(value.code)?value.code:'state_unknown',runtime:['electron','chrome'].includes(value.runtime)?value.runtime:undefined,connectionName:safeText(value.connectionName)}));
      const snapshots=[],work=[],preserved=[];
      for(const issue of catalog.issues)if(allowPreservation&&issue.preservationSafe&&issue.code==='profile_intent_unknown')preserved.push({issue:issue.code,runtime:issue.runtime,connectionName:safeText(issue.connectionName)});
      for(const source of catalog.sources){
        if(expired)return blocked('state_unknown');
        const label={runtime:['electron','chrome'].includes(source.runtime)?source.runtime:undefined,connectionName:safeText(source.connectionName)};
        try{
          const saved=await source.read();
          if(!saved||typeof saved!=='object'){blockers.push({code:'storage_unknown',...label});continue;}
          const current=await source.current();
          if(connectionIdentity(saved)!==connectionIdentity(current)){blockers.push({code:'connection_unknown',...label});continue;}
          if(identity(saved)!==identity(current)){blockers.push({code:'storage_unknown',...label});continue;}
          snapshots.push({source,signature:identity(saved)});
          const canPreserve=allowPreservation&&(source.maintenanceStopped===true||source.retained&&source.quiescent===true);
          if(saved.scheduler?.claim&&!canPreserve)blockers.push({code:'claim_unknown',...label});
          if(canPreserve) preserved.push({connection:connectionIdentity(saved),claim:saved.scheduler?.claim});
          for(const job of pendingJobs(saved))work.push({source,label,job});
        }catch{blockers.push({code:'storage_unknown',...label});}
      }
      for(let offset=0;offset<work.length&&!expired;offset+=4){
        const rows=await Promise.all(work.slice(offset,offset+4).map(async({source,label,job})=>{
          const info={...label,jobId:job.id,attempt:job.attempt};
          try{
            // A manually replaced connection is dormant. Preserve its records
            // without requiring credentials that may already have been revoked.
            if(allowPreservation && (source.maintenanceStopped===true||source.retained&&source.quiescent===true)){preserved.push({jobId:job.id,attempt:job.attempt});return null;}
            const latest=await source.getJob(job.id,job.attempt);
            if(!latest||latest.id!==job.id||latest.attempt!==job.attempt||source.sessionId&&latest.sessionId!==source.sessionId||!phases.has(latest.phase))return{code:'state_unknown',...info};
            info.title=safeText(latest.title);info.phase=latest.phase;
            if(allowPreservation && latest.phase==='stopped' && latest.reclaimable===false && latest.submission==='none' && unsubmittedUpload(latest.checkpoint,job) && typeof source.readCheckpoint==='function' && unsubmittedUpload(await source.readCheckpoint(job),job)){
              preserved.push({jobId:job.id,attempt:job.attempt,sessionId:latest.sessionId,phase:latest.phase});
              return null;
            }
            if(['review','attention'].includes(latest.phase)||terminal.has(latest.phase)&&latest.reclaimable!==true)return{code:'pending_review',...info};
            if(!terminal.has(latest.phase))return{code:'pending_task',...info};
            return null;
          }catch{return{code:'state_unknown',...info};}
        }));blockers.push(...rows.filter(Boolean));
      }
      if(expired)return blocked('state_unknown');
      reason=busy();if(reason)return blocked(reason,blockers);
      for(const{source,signature}of snapshots){
        try{if(identity(await source.read())!==signature||identity(await source.current())!==signature)return blocked('storage_unknown',blockers);}
        catch{return blocked('storage_unknown',blockers);}
      }
      reason=busy();if(reason)return blocked(reason,blockers);
      if(blockers.length)return blocked(blockers[0].code,blockers);
      if(preserved.length)return {code:'preserved_tasks',preservation:{signature:createHash('sha256').update(JSON.stringify({sources:snapshots.map(s=>s.signature),preserved:preserved.map(value=>JSON.stringify(value)).sort()})).digest('hex')}};
      return null;
    };
    try{return await Promise.race([inspect(),new Promise(resolve=>{timer=setTimeout(()=>{expired=true;resolve(blocked('state_unknown'));},timeoutMs);})]);}
    finally{clearTimeout(timer);}
  };
}
module.exports = { createUpdateBarrier };

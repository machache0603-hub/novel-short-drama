(function (root, factory) {
  const tools = factory();
  const api = { ...tools, install: factory };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasUploadDiagnostics = api;
})(globalThis, function uploadDiagnosticTools(install) {
  'use strict';
  const states = ['sdk_error','sdk_rejected','upload_auth','upload_timeout','upload_aborted','receipt_shape','receipt_dimensions','receipt_unavailable','journal_write_failed','resume_requested','resume_started','resume_active','resume_missing','resume_completed','resume_blocked','resume_identity','resume_unsupported','resume_noop','upload_completed'];
  const stages = ['routing','checksum','prepare','initialize','transfer','merge','commit','browser'];
  const classes = ['transport','timeout','authorization','timestamp','rate_limit','server','file_read','result','cancelled','unknown'];
  const sources = ['checkpoint_save','event_report','receipt_save','diagnostic_save'];
  const failure = state => !['resume_requested','resume_started','resume_active','upload_completed'].includes(state);
  const integer = value => typeof value === 'number' && Number.isSafeInteger(value) ? value : typeof value === 'string' && /^-?\d{1,16}$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
  const own = (value, key) => { try { return value && typeof value === 'object' ? Object.getOwnPropertyDescriptor(value,key)?.value : undefined; } catch { return undefined; } };
  const timingKeys = ['downloadMs','pageTransferMs','pageValidationMs','sdkUploadMs','authorizationMs','serverUploadMs','bindingMs'];
  function timings(values) {
    if (!Array.isArray(values)) return undefined;
    const result=[], seen=new Set();
    for (const value of values.slice(0,11)) {
      if (!value || typeof value.assetId!=='string' || !/^[\w:-]{1,200}$/.test(value.assetId) || value.assetId==='0' || !/^[a-f0-9]{64}$/.test(value.sha256||'') || !Number.isInteger(value.referenceIndex) || value.referenceIndex<0 || value.referenceIndex>10 || seen.has(value.referenceIndex) || !Number.isSafeInteger(value.bytes) || value.bytes<1 || value.bytes>100*1024*1024) continue;
      const out={assetId:value.assetId,sha256:value.sha256,referenceIndex:value.referenceIndex,bytes:value.bytes};
      for (const key of timingKeys) if (Number.isSafeInteger(value[key]) && value[key]>=0 && value[key]<=86400000) out[key]=value[key];
      seen.add(value.referenceIndex);result.push(out);
    }
    return result.sort((a,b)=>a.referenceIndex-b.referenceIndex);
  }
  function mergeTimings(before,after) {
    if (!Array.isArray(before) && !Array.isArray(after)) return undefined;
    const result=new Map();
    for (const value of [...(timings(before)||[]),...(timings(after)||[])]) {
      const old=result.get(value.referenceIndex);
      if (old && (old.assetId!==value.assetId || old.sha256!==value.sha256 || old.bytes!==value.bytes)) continue;
      result.set(value.referenceIndex,{...value,...old});
    }
    return [...result.values()].sort((a,b)=>a.referenceIndex-b.referenceIndex);
  }
  function observation(value) {
    if (!value || !Number.isInteger(value.referenceIndex) || value.referenceIndex<0 || value.referenceIndex>10 || !Number.isSafeInteger(value.revision) || value.revision<0 || !states.includes(value.state)) return undefined;
    const out={referenceIndex:value.referenceIndex,revision:value.revision,state:value.state};
    if(stages.includes(value.stage))out.stage=value.stage;
    if(Number.isInteger(value.httpStatus)&&value.httpStatus>=100&&value.httpStatus<=599)out.httpStatus=value.httpStatus;
    if(Number.isSafeInteger(value.code))out.code=value.code;
    if(classes.includes(value.error))out.error=value.error;
    if(Number.isInteger(value.sdkStatus)&&value.sdkStatus>=0&&value.sdkStatus<=3)out.sdkStatus=value.sdkStatus;
    return out;
  }
  function sanitize(value) {
    if(value?.stage!=='reference_upload')return {};
    const out={};
    if(sources.includes(value.failureSource))out.failureSource=value.failureSource;
    const measured=timings(value.referenceTimings);if(measured)out.referenceTimings=measured;
    if(Number.isInteger(value.referenceIndex)&&value.referenceIndex>=0&&value.referenceIndex<=10)out.referenceIndex=value.referenceIndex;
    if(states.includes(value.uploadState))out.uploadState=value.uploadState;
    if(Number.isSafeInteger(value.uploadCode))out.uploadCode=value.uploadCode;
    if(stages.includes(value.uploadStage))out.uploadStage=value.uploadStage;
    if(classes.includes(value.uploadError))out.uploadError=value.uploadError;
    if(Number.isSafeInteger(value.uploadRevision)&&value.uploadRevision>=0)out.uploadRevision=value.uploadRevision;
    if(Number.isInteger(value.uploadSdkStatus)&&value.uploadSdkStatus>=0&&value.uploadSdkStatus<=3)out.uploadSdkStatus=value.uploadSdkStatus;
    const first=observation(value.uploadFirst);if(first&&failure(first.state))out.uploadFirst=first;
    if(Array.isArray(value.uploadHistory))out.uploadHistory=value.uploadHistory.slice(-8).map(observation).filter(Boolean);
    return out;
  }
  function merge(previous, next) {
    const before=sanitize(previous),after=sanitize(next),out={stage:'reference_upload',...before,...after};
    const measured=mergeTimings(before.referenceTimings,after.referenceTimings);if(measured)out.referenceTimings=measured;
    if(Number.isInteger(next?.httpStatus)&&next.httpStatus>=100&&next.httpStatus<=599)out.httpStatus=next.httpStatus;
    if(Number.isSafeInteger(next?.businessCode))out.businessCode=next.businessCode;
    // Legacy records without this evidence are not invented into a first event.
    const first=before.uploadFirst||after.uploadFirst;if(first)out.uploadFirst=first;
    if(before.failureSource){
      out.failureSource=before.failureSource;
      if(Number.isInteger(previous?.httpStatus)&&previous.httpStatus>=100&&previous.httpStatus<=599)out.httpStatus=previous.httpStatus;
      if(Number.isSafeInteger(previous?.businessCode))out.businessCode=previous.businessCode;
    }
    const history=[],seen=new Set();
    for(const item of [...(before.uploadHistory||[]),...(after.uploadHistory||[])]){const key=JSON.stringify(item);if(!seen.has(key)){seen.add(key);history.push(item);}}
    if(history.length)out.uploadHistory=history.slice(-8);
    return out;
  }
  function equal(left,right) {
    const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
    return JSON.stringify(ordered(left))===JSON.stringify(ordered(right));
  }
  function classify(code,status) {
    if(code===100006)return 'timestamp';
    if([100009,100010,100012,100013,100026,100028].includes(code)||status===401||status===403)return 'authorization';
    if(code===100018||status===429)return 'rate_limit';
    if(status===408||status===504)return 'timeout';
    if(status>=500)return 'server';
    if([1000001,1000003,1003003].includes(code))return 'file_read';
    if(code===1005001)return 'result';
    if(status===0)return 'transport';
    return 'unknown';
  }
  function capture(event) {
    const extra=own(event,'extra'),res=own(event,'res')||own(extra,'res'),xhr=own(event,'xhr');
    const rawStatus=integer(own(res,'status')??own(xhr,'status'));
    const code=integer(own(extra,'errorCode'));
    const map={selectRoute:'routing',crc32:'checksum',preUpload:'prepare',initUploadID:'initialize',process:'transfer',fileMerge:'merge',merge:'merge',complete:'commit',getMeta:'commit',commit:'commit',browserError:'browser'};
    const out={uploadError:classify(code,rawStatus)};
    if(code!==undefined)out.uploadCode=code;
    const stage=own(event,'stage');if(typeof stage==='string'&&Object.hasOwn(map,stage))out.uploadStage=map[stage];
    if(rawStatus>=100&&rawStatus<=599)out.httpStatus=rawStatus;
    // Only a known exact SDK control message changes this closed category.
    if(own(extra,'message')==='refreshToken error')out.uploadState='upload_auth';
    return out;
  }
  function binding(uploader,key,file) {
    try {
      if(!(typeof key==='string'&&key.length>0&&key.length<=256||typeof key==='number'&&Number.isSafeInteger(key)))return undefined;
      const instance=uploader.getInstance(),tasks=own(instance,'tasks'),task=own(tasks,key),options=own(task,'options');
      if(!task||own(options,'file')!==file)return undefined;
      return {instance,task,file,key};
    } catch { return undefined; }
  }
  function probe(uploader,key,bound) {
    try {
      if(!bound)return {state:'resume_unsupported'};
      const instance=uploader.getInstance();if(instance!==bound.instance||key!==bound.key)return {state:'resume_identity'};
      const tasks=own(instance,'tasks'),lists=own(instance,'taskList');
      if(!tasks||!lists)return {state:'resume_unsupported'};
      const task=own(tasks,key);if(!task)return {state:'resume_missing'};
      if(task!==bound.task||own(own(task,'options'),'file')!==bound.file)return {state:'resume_identity'};
      const status=own(task,'status'),detail=Number.isInteger(status)&&status>=0&&status<=3?{uploadSdkStatus:status}:{};
      if(own(task,'isBreak')===true||status===2)return {state:'resume_blocked',...detail};
      if(status===0)return {state:'resume_completed',...detail};
      if(status===1)return {state:'resume_active',...detail};
      const steps=own(lists,key),current=own(task,'currentTask');
      if(status!==3||!Array.isArray(steps)||!Array.isArray(own(own(task,'task'),'tasks'))||!Number.isSafeInteger(current)||current<0)return {state:'resume_unsupported',...detail};
      if(!steps.length||!steps.some(step=>own(step,'index')===current))return {state:'resume_blocked',...detail};
      return {state:'paused',...detail};
    } catch { return {state:'resume_unsupported'}; }
  }
  const api={version:1,states,stages,classes,observation,sanitize,merge,equal,capture,binding,probe,timings,mergeTimings,isFailure:failure};
  if(install){window.__mojianCanvasUploadDiagnosticsV1=api;return {version:1};}
  return api;
});

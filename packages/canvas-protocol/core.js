/* Shared by the Electron helper and Chrome bridge. No browser credentials leave
 * the page transport. Private workspace fields are confined to this adapter. */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./references.js') : root.CanvasProtocolReferences);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasProtocol = api;
})(globalThis, function (referenceTools) {
  'use strict';
  const BASE = '/creativity/canvas_workspace/';
  const RATIOS = ['auto', '16:9', '9:16', '1:1', '4:3', '3:4'];
  const MEDIA_LIMIT = 200 * 1024 * 1024;
  const DIAGNOSTIC_STAGES = ['workspace_create', 'workspace_read', 'reference_upload', 'reference_register', 'node_create', 'generation_submit', 'generation_poll'];
  const FAILURE_SOURCES = ['checkpoint_save','event_report','receipt_save','diagnostic_save'];
  const FAILURE_REASONS = ['session_unavailable','protocol_unavailable','transport_timeout','create_unknown','node_unknown','submission_unknown','identity_mismatch','generation_failed','download_failed','storage_unknown','checkpoint_invalid','worker_error','quota_exhausted','model_access','reference_invalid','reference_upload_unavailable','reference_upload_unknown','reference_register_unknown','retry_unavailable'];
  const numericCode = value => typeof value === 'number' && Number.isSafeInteger(value) ? value : typeof value === 'string' && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
  function safeDiagnostic(value) {
    const result = {};
    if (Number.isInteger(value?.httpStatus) && value.httpStatus >= 100 && value.httpStatus <= 599) result.httpStatus = value.httpStatus;
    if (Number.isSafeInteger(value?.businessCode)) result.businessCode = value.businessCode;
    if (DIAGNOSTIC_STAGES.includes(value?.stage)) result.stage = value.stage;
    if (FAILURE_SOURCES.includes(value?.failureSource)) result.failureSource = value.failureSource;
    if (Number.isInteger(value?.assetStatus) && value.assetStatus >= 0 && value.assetStatus <= 3) result.assetStatus = value.assetStatus;
    if (value?.stage === 'reference_upload') {
      Object.assign(result,referenceTools?.safeUploadDiagnostic?.(value));
    }
    const timings=referenceTools?.safeReferenceTimings?.(value?.referenceTimings);
    if(timings)result.referenceTimings=timings;
    for (const key of ['taskCode', 'assetCode']) if (Number.isSafeInteger(value?.[key])) result[key] = value[key];
    return Object.keys(result).length ? result : undefined;
  }
  function safeFailure(job, value) {
    if (!id(job?.id) || !Number.isSafeInteger(job.attempt) || job.attempt < 1 || !FAILURE_REASONS.includes(value?.reason) || !['failed','attention','review'].includes(value?.phase)) fail('checkpoint_invalid');
    const diagnostic = safeDiagnostic(value.diagnostic);
    return { jobId: job.id, attempt: job.attempt, phase: value.phase, reason: value.reason, ...(diagnostic ? { diagnostic } : {}) };
  }
  class ProtocolError extends Error {
    constructor(reason, phase = 'attention', diagnostic) {
      super(reason); this.name = 'ProtocolError'; this.reason = reason; this.code = reason; this.phase = phase;
      this.diagnostic = safeDiagnostic(diagnostic);
    }
  }
  const fail = (reason, phase, diagnostic) => { throw new ProtocolError(reason, phase, diagnostic); };
  const id = value => typeof value === 'string' && /^[\w:-]{1,200}$/.test(value) && value !== '0';
  function safeMediaUrl(value) {
    if (typeof value !== 'string' || value.length > 20000) return '';
    try {
      const u = new URL(value);
      const hosts = ['doubao.com', 'doubaocdn.com', 'byteimg.com', 'ibyteimg.com', 'bytecdn.cn', 'bytecdn.com', 'douyinvod.com', 'byteoversea.com', 'ibytedtos.com', 'volcvideo.com', 'bytedance.com'];
      return u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h)) ? u.href : '';
    } catch { return ''; }
  }
  function validateMediaBytes(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.byteLength < 12 || bytes.byteLength > MEDIA_LIMIT) fail('download_failed');
    if (String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp') return { mime: 'video/mp4', extension: '.mp4' };
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { mime: 'video/webm', extension: '.webm' };
    fail('download_failed');
  }
  function object(value) {
    if (typeof value === 'string' && value.length <= 2e6) { try { value = JSON.parse(value); } catch { return {}; } }
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
  function base64(value) {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) return new Uint8Array();
    if (typeof atob === 'function') return Uint8Array.from(atob(normalized), c => c.charCodeAt(0));
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(normalized, 'base64'));
    return new Uint8Array();
  }
  async function mediaToken(value, seed) {
    if (typeof value !== 'string' || value.length > 20000) return '';
    const direct = safeMediaUrl(value); if (direct) return direct;
    let bytes; try { bytes = base64(value); } catch { return ''; }
    const plain = safeMediaUrl(new TextDecoder().decode(bytes)); if (plain) return plain;
    if (!value.startsWith('qAAB') || !seed || !globalThis.crypto?.subtle) return '';
    // Reference format: AES-CBC material derived from the returned key_seed.
    const salt = Uint8Array.from('4dd4c2e6b83162090e52b3c7a6733ba41cb2462b829ab58a196b39db57177524f49baf7f08e8d68d26a72e37c1a95a2f1f05a51892aef2949732b62a38aadd58'.match(/../g), h => parseInt(h, 16));
    try {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-512', base64(seed).subarray(0, 32)));
      const joined = new Uint8Array(hash.length + salt.length); joined.set(hash); joined.set(salt, hash.length);
      const material = new Uint8Array(await crypto.subtle.digest('SHA-512', joined));
      const a = material.subarray(0, 16), b = material.subarray(16, 32);
      const candidates = [[bytes.subarray(4), a, b], [bytes.subarray(4), b, a]];
      if (bytes.length > 36) candidates.push([bytes.subarray(36), a, bytes.subarray(20, 36)], [bytes.subarray(36), a, b]);
      for (const [payload, raw, iv] of candidates) {
        try {
          const key = await crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['decrypt']);
          const url = safeMediaUrl(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, payload)));
          if (url) return url;
        } catch { /* Unknown tokens remain unavailable. */ }
      }
    } catch { /* Only verified URLs can leave this function. */ }
    return '';
  }
  async function resultUrl(video) {
    let budget = 2000; let seed = ''; const candidates = [];
    const visit = (value, depth = 0) => {
      if (--budget < 0 || depth > 12) return;
      if (Array.isArray(value)) { for (const v of value) visit(v, depth + 1); return; }
      const record = object(value); if (record.encryption_method) return;
      if (typeof record.key_seed === 'string') seed = record.key_seed.slice(0, 10000);
      for (const key of ['main_url', 'man_url', 'play_url', 'download_url']) if (typeof record[key] === 'string') candidates.push(record[key]);
      for (const [key, v] of Object.entries(record)) if (!/cover|poster|image|avatar|thumb/i.test(key) && v && (typeof v === 'object' || typeof v === 'string' && /^\s*\{/.test(v))) visit(v, depth + 1);
    };
    visit(video);
    for (const candidate of candidates) {
      const value = await mediaToken(candidate, seed); if (!value) continue;
      const u = new URL(value);
      if (u.searchParams.get('lr') === 'unwatermarked' || u.searchParams.get('logo_type') === 'unwatermarked') return value;
    }
    return '';
  }
  function validateJob(job) {
    if (!id(job?.id) || !Number.isSafeInteger(job.attempt) || job.attempt < 1) fail('checkpoint_invalid');
    if (typeof job.prompt !== 'string' || !job.prompt.trim() || job.prompt.length > 4000) fail('protocol_unavailable');
    const p = job.params || {};
    if (!Number.isInteger(p.durationSec) || p.durationSec < 1 || p.durationSec > 15 || !RATIOS.includes(p.aspectRatio)) fail('protocol_unavailable');
    if (p.resolution || p.seed != null || p.generateAudio != null || p.cameraMovement || p.firstFrameAssetId || p.lastFrameAssetId || p.mode && !['text', 'omni'].includes(p.mode) || p.audio || p.sound) fail('protocol_unavailable');
    const refs = job.references || [];
    if (!Array.isArray(refs) || refs.length > 11 || refs.filter(r => r.kind === 'image').length > 10 || refs.filter(r => r.kind === 'video').length > 1 || refs.length && (!referenceTools || p.mode !== 'omni')) fail('reference_invalid');
    for (const [index, ref] of refs.entries()) {
      try { referenceTools.validateReference(ref); } catch { fail('reference_invalid'); }
      if (ref.referenceIndex !== index || refs.findIndex(r => r.assetId === ref.assetId) !== index) fail('reference_invalid');
    }
    if (refs.length) { try { referenceTools.buildPrompt(job.prompt, refs); } catch { fail('reference_invalid'); } }
    if (job.model && !['seedance-2.0-fast', 'Seedance2.0Fast'].includes(job.model)) fail('model_access');
  }
  async function runJob(options) {
    const { job, request, persist } = options;
    validateJob(job);
    const cp = options.checkpoint || job.checkpoint || {};
    const now = options.now || Date.now, randomId = options.randomId || (() => crypto.randomUUID());
    const guard = options.guard || (async () => {}), sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    const guardLocal = options.guardLocal || guard;
    const notify = options.onPhase || (async () => {});
    if (cp.schemaVersion != null && cp.schemaVersion !== 1 || cp.jobId && cp.jobId !== job.id || cp.attempt != null && cp.attempt !== job.attempt) fail('checkpoint_invalid');
    if (cp.deadlineAt != null && (!Number.isSafeInteger(cp.deadlineAt) || cp.deadlineAt <= 0)) fail('checkpoint_invalid');
    Object.assign(cp, { schemaVersion: 1, jobId: job.id, attempt: job.attempt });
    cp.stage ||= 'new'; cp.phase ||= 'preparing'; cp.submission ||= 'none'; cp.deadlineAt ||= now() + 20 * 60_000;
    const retry = job.retrySource;
    if (retry && (!id(retry.jobId) || !Number.isSafeInteger(retry.attempt) || retry.attempt < 1 || !id(retry.marker) || !id(retry.requestId) || !id(retry.taskIds?.canvas_id) || !id(retry.taskIds?.canvas_sub_id) || !id(job.sessionId) || !['node_ready','exec_intent','accepted','generating','downloading','received'].includes(cp.stage) || !id(cp.workspaceId) || !id(cp.conversationId) || !id(cp.itemId))) fail('checkpoint_invalid');
    const marker = retry ? retry.marker : job.id + ':' + job.attempt;
    if (retry) {
      const refs = job.references || [];
      if ((cp.references || []).length !== refs.length) fail('checkpoint_invalid');
      for (const [index, ref] of refs.entries()) {
        const receipt = cp.references[index];
        if (receipt?.phase !== 'registered' || receipt.referenceIndex !== index) fail('checkpoint_invalid');
        try { referenceTools.validateReceipt(receipt, ref); } catch { fail('checkpoint_invalid'); }
      }
    }
    const serialize=options.serialize|| (operation=>operation());
    const save = (phase, stage = cp.stage, failure, change, confirm = false) => serialize(async () => {
      change?.();
      cp.phase = phase; cp.stage = stage;
      try { await persist(JSON.parse(JSON.stringify(cp)), failure, { confirm: confirm || !!failure }); } catch (error) { fail('storage_unknown', 'attention', error?.diagnostic); }
      await notify(phase);
    });
    const checked = async (path, body, permitted = false) => {
      await (permitted ? guardLocal : guard)();
      try { const result = await request(path, body); await (permitted ? guardLocal : guard)(); return result; }
      catch (error) {
        const stage = path === BASE + 'doc/create' ? 'workspace_create' : path === BASE + 'doc/actions' ? 'node_create' : path === BASE + 'tool/exec' ? 'generation_submit' : path === '/alice/resource/register' ? 'reference_register' : cp.submission === 'accepted' ? 'generation_poll' : 'workspace_read';
        if (error && typeof error === 'object') error.diagnostic = safeDiagnostic({ ...safeDiagnostic(error.diagnostic), stage });
        throw error;
      }
    };
    const write = async (path, body, phase, stage) => {
      if (now() >= cp.deadlineAt) fail('transport_timeout');
      if (typeof options.authorizeWrite !== 'function') fail('protocol_unavailable');
      if (options.beforeWrite) await options.beforeWrite();
      await guard(); await save(phase, stage, undefined, undefined, true);
      try {
        if (await options.authorizeWrite(JSON.parse(JSON.stringify(cp))) !== true) fail(stage === 'exec_intent' ? 'submission_unknown' : stage === 'create_intent' ? 'create_unknown' : 'node_unknown', 'review');
        return await checked(path, body, true);
      }
      catch (error) {
        if (error?.reason === 'stopped' || error?.code === 'stopped') throw error;
        if (error?.rejected === true) { cp.submission = stage === 'exec_intent' ? 'rejected' : cp.submission; fail('generation_failed', 'failed', error.diagnostic); }
        if (stage === 'exec_intent') cp.submission = 'unknown';
        await save('review');
        fail(stage === 'exec_intent' ? 'submission_unknown' : stage === 'create_intent' ? 'create_unknown' : 'node_unknown', 'review', error?.diagnostic);
      }
    };
    const read = async () => {
      if (!id(cp.workspaceId) || !id(cp.conversationId)) fail('create_unknown', 'review');
      const data = await checked(BASE + 'doc/get', { req: { conversation_id: cp.conversationId, canvas_workspace_id: cp.workspaceId, ...(cp.itemId ? { item_ids: [cp.itemId] } : {}), need_idgen_session: !cp.idgenSession } });
      if (data?.snapshot?.canvas_workspace_id !== cp.workspaceId || !/^\d+$/.test(String(data.snapshot.version))) fail('identity_mismatch', 'review');
      cp.workspaceVersion = String(data.snapshot.version);
      if (data.idgen_session) cp.idgenSession = data.idgen_session;
      return cp.itemId ? data.snapshot.doc?.items?.[cp.itemId] : undefined;
    };
    const checkNode = item => {
      if (!item || item.id !== cp.itemId || item.type !== 102 || item.ext?.mojian_canvas_protocol_v1 !== marker) fail('identity_mismatch', 'review');
    };
    const prepareReferences = async () => {
      const refs=job.references||[];
      if(!refs.length){if(cp.references?.length)fail('checkpoint_invalid');return;}
      cp.references ||= [];
      if(!Array.isArray(cp.references)||cp.references.length>refs.length)fail('checkpoint_invalid');
      const receiptKeys=['uri','vid','width','height','format','codec','duration'];
      for(const [index,receipt] of cp.references.entries()){
        const ref=refs[index];
        if(!receipt||receipt.assetId!==ref.assetId||receipt.sha256!==ref.sha256||receipt.referenceIndex!==index||!['intent','uploaded','register_intent','registered'].includes(receipt.phase))fail('checkpoint_invalid');
      }
      const storeUploaded=async(index,uploaded)=>{
        const ref=refs[index];
        try{referenceTools.validateReceipt(uploaded,ref);}catch{fail('checkpoint_invalid');}
        await save('preparing',cp.stage,undefined,()=>{
          const receipt=cp.references[index];
          if(!receipt||receipt.assetId!==ref.assetId||receipt.sha256!==ref.sha256||receipt.referenceIndex!==index||receipt.phase!=='intent')fail('checkpoint_invalid');
          for(const key of receiptKeys)if(uploaded[key]!=null)receipt[key]=uploaded[key];
          receipt.phase='uploaded';
        });
      };
      const pendingController=new AbortController();
      const recover=async index=>{
        const ref=refs[index],receipt=cp.references[index];
        if(receipt.phase==='register_intent')fail('reference_register_unknown','review');
        if(receipt.phase!=='intent')return;
        let recovered;
        try{recovered=await options.recoverReference?.(ref,marker+':ref:'+index,JSON.parse(JSON.stringify(cp)),pendingController.signal);}
        catch(error){
          if(error?.reason==='stopped')throw error;
          if(error?.reason==='storage_unknown')fail('storage_unknown','attention',{...safeDiagnostic(error.diagnostic),stage:'reference_upload',referenceIndex:index,uploadState:'journal_write_failed'});
          fail('reference_upload_unknown','review',{...safeDiagnostic(error?.diagnostic),stage:'reference_upload',referenceIndex:index,uploadState:safeDiagnostic(error?.diagnostic)?.uploadState||'receipt_unavailable'});
        }
        if(!recovered)fail('reference_upload_unknown','review',{stage:'reference_upload',referenceIndex:index,uploadState:'receipt_unavailable'});
        await storeUploaded(index,recovered);
      };
      const skipped={};let firstFailure;
      const failure=error=>{if(error!==skipped&&!firstFailure){firstFailure=error;pendingController.abort();}};
      const upload=async(index,before=Promise.resolve(),dispatched)=>{
        const ref=refs[index];let receipt,authorized=false;
        if(firstFailure)throw skipped;
        if(typeof options.uploadReference!=='function')fail('reference_upload_unavailable');
        try{
          const uploaded=await options.uploadReference(ref,marker+':ref:'+index,async reserve=>{
            await before;
            if(firstFailure)throw skipped;
            if(authorized||now()>=cp.deadlineAt)fail('reference_upload_unknown','review');
            const waitingSignal=AbortSignal.any([pendingController.signal,AbortSignal.timeout(Math.min(2147483647,Math.max(1,cp.deadlineAt-now())))]);
            const release=await reserve?.(waitingSignal);
            try{
              await guard();if(firstFailure)throw skipped;if(now()>=cp.deadlineAt)fail('transport_timeout');
              await save('preparing',cp.stage,undefined,()=>{
                if(cp.references.length!==index)fail('checkpoint_invalid');
                receipt={assetId:ref.assetId,sha256:ref.sha256,referenceIndex:index,phase:'intent'};
                cp.references.push(receipt);
              },true);
              await guardLocal();
              if(await options.authorizeWrite(JSON.parse(JSON.stringify(cp)),'reference:'+ref.assetId)!==true)fail('reference_upload_unknown','review');
              authorized=true;return release;
            }catch(error){release?.();throw error;}
          },dispatched);
          if(!authorized)fail('reference_upload_unknown','review');
          await storeUploaded(index,uploaded);
        }catch(error){
          if(error===skipped||error?.reason==='stopped')throw error;
          const diagnostic=safeDiagnostic({...safeDiagnostic(error?.diagnostic),stage:'reference_upload',referenceIndex:index});
          if(error?.reason==='storage_unknown')fail('storage_unknown','attention',{...diagnostic,uploadState:'journal_write_failed'});
          if(receipt)fail('reference_upload_unknown','review',diagnostic);
          fail(error?.reason==='reference_invalid'?'reference_invalid':'reference_upload_unavailable','attention',diagnostic);
        }
      };
      const register=async index=>{
        const ref=refs[index],receipt=cp.references[index];
        try{referenceTools.validateReceipt(receipt,ref);}catch{fail('checkpoint_invalid');}
        if(receipt.phase!=='uploaded')return;
        await guard();if(now()>=cp.deadlineAt)fail('transport_timeout');
        await save('preparing',cp.stage,undefined,()=>{receipt.phase='register_intent';},true);
        if(await options.authorizeWrite(JSON.parse(JSON.stringify(cp)),'register:'+ref.assetId)!==true)fail('reference_register_unknown','review');
        try{
          const registered=await checked('/alice/resource/register',referenceTools.buildRegistration(ref,receipt,job),true);
          const uri=ref.kind==='image'?receipt.uri:'vod://doubao_user_video/'+receipt.vid;
          const resourceId=registered?.[uri]?.resource_id;
          if(!id(resourceId))fail('reference_register_unknown','review');
          await save('preparing',cp.stage,undefined,()=>{receipt.resourceId=resourceId;receipt.phase='registered';});
        }catch(error){if(error?.reason==='stopped')throw error;fail('reference_register_unknown','review',error?.diagnostic);}
      };
      if(!options.parallelReferences){
        for(let index=0;index<refs.length;index++){
          if(cp.references[index])await recover(index);else await upload(index);
          await register(index);
        }
        return;
      }
      // 先核对全部原 intent，不借升级重新上传。每个未知项独立消费本次继续许可。
      const originalCount=cp.references.length;
      await Promise.all(cp.references.map((_,index)=>recover(index).catch(failure)));
      if(firstFailure)throw firstFailure;
      let preceding=Promise.resolve();const transfers=[];
      for(let index=originalCount;index<refs.length;index++){
        const before=preceding;let unlock;
        preceding=new Promise(resolve=>{unlock=resolve;});
        // 下载和页面准备可乱序；取得槽位、持久意图、许可和派发严格按序号。
        transfers.push(upload(index,before,unlock).catch(failure).finally(unlock));
      }
      await Promise.all(transfers);
      // 所有已派发回执先保存，才发布时间上第一次失败；不会丢弃后到的成功。
      if(firstFailure)throw firstFailure;
      for(let index=0;index<refs.length;index++)await register(index);
    };
    try {
      await guard();
      if (cp.stage === 'create_intent' && !cp.workspaceId) fail('create_unknown', 'review');
      if (cp.stage === 'new') {
        const created = await write(BASE + 'doc/create', { req: { conversation_id: '0', title: '画布视频 ' + job.id, initial_assets: [], create_new_conversation: true, conversation_init_ext: JSON.stringify({ agent_task_param: JSON.stringify({ runtime_type: 1 }), mode_id: '3', model_item_key: '9', reasoning_effort: '3' }) } }, 'preparing', 'create_intent');
        if (!id(created?.conversation_id) || !id(created.snapshot?.canvas_workspace_id)) fail('create_unknown', 'review');
        cp.conversationId = created.conversation_id; cp.workspaceId = created.snapshot.canvas_workspace_id;
        await save('preparing', 'workspace_ready');
      }
      if (cp.stage === 'workspace_ready') {
        await prepareReferences();
        await read();
        if (!/^[A-Za-z0-9]{10}$/.test(cp.idgenSession || '')) fail('protocol_unavailable');
        const prefix = randomId().replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
        if (prefix.length !== 8) fail('checkpoint_invalid');
        cp.itemId = prefix + '-' + cp.idgenSession + '-0202';
        const node = { id: cp.itemId, type: 102, title: (job.title || '视频').slice(0, 120), frame_id: '', transform: { x: 0, y: 0, width: 2048, height: 2048, rotation: 0, z_index: 1, flip_horizontal: false, flip_vertical: false }, status: 1, version: 1, created_by: 2, ext: { mojian_canvas_protocol_v1: marker }, asset: { asset_key: '', asset_short_url: '', type: 2, ext: {}, status: 0, video_info: {} } };
        const reply = await write(BASE + 'doc/actions', { req: { canvas_workspace_id: cp.workspaceId, workspace_version: cp.workspaceVersion, actions: [{ type: 101, base_version: '0', target_item: node }] } }, 'preparing', 'node_intent');
        if (reply?.is_success !== true || !reply.results?.some(v => v.result_item?.id === cp.itemId && (v.result_code == null || Number(v.result_code) === 0))) fail('node_unknown', 'review');
        await save('preparing', 'node_ready');
      }
      // A lost node-creation acknowledgement is resolved by its pre-saved ID and
      // ownership marker. Absence is not permission to repeat the write.
      if (cp.stage === 'node_intent') {
        const item = await read(); if (!item) fail('node_unknown', 'review'); checkNode(item);
        if (item.asset?.gen_task_info || [1, 2, 3].includes(item.asset?.status)) fail('identity_mismatch', 'review');
        await save('preparing', 'node_ready');
      }
      if (cp.stage === 'node_ready') {
        const item = await read(); checkNode(item);
        if (retry) {
          const info = item.asset?.gen_task_info, ids = info?.extras;
          if (item.asset?.status !== 3 || info?.code !== 2 || ids?.canvas_id !== retry.taskIds.canvas_id || ids?.canvas_sub_id !== retry.taskIds.canvas_sub_id || info.request_id && info.request_id !== retry.requestId) fail('retry_unavailable', 'attention');
        } else if (item.asset?.gen_task_info || [1, 2, 3].includes(item.asset?.status)) fail('identity_mismatch', 'review');
        // A retry interrupted before its intent/grant still keeps the same
        // preassigned request ID on explicit continuation. Never replace it.
        if (!retry || !cp.requestId) cp.requestId = 'canvas-video:' + cp.itemId + ':' + randomId();
        cp.submission = 'intent';
        if (retry && cp.requestId === retry.requestId) fail('checkpoint_invalid');
        const refs = job.references || [];
        if (refs.length && (cp.references?.length !== refs.length || cp.references.some(r => r.phase !== 'registered'))) fail('checkpoint_invalid');
        const prompt = refs.length ? referenceTools.buildPrompt(job.prompt, refs) : job.prompt;
        const accepted = await write(BASE + 'tool/exec', { req: { canvas_workspace_id: cp.workspaceId, biding_item: item, execute_request: { request_id: cp.requestId, operation: { canvas_type: 50, generate_type: 1, prompt, use_model: 'seedance_v2.0', video_param: { duration: job.params.durationSec, ratio: job.params.aspectRatio }, ...(refs.length ? { attachments: referenceTools.attachments(prompt, refs, cp.references) } : {}) }, canvas_context: { conversation_id: cp.conversationId, trigger_scene: 'infinite_canvas_video_generator' } }, callback_args: randomId(), workspace_version: cp.workspaceVersion } }, 'submitting', 'exec_intent');
        if (accepted?.canvas_workspace_id !== cp.workspaceId || accepted.binding_item?.id !== cp.itemId || accepted.task_snapshot?.request_id !== cp.requestId) fail('submission_unknown', 'review');
        const ids = accepted.binding_item.asset?.gen_task_info?.extras || {};
        if (!id(ids.canvas_id) || !id(ids.canvas_sub_id)) fail('submission_unknown', 'review');
        if (retry && ids.canvas_id === retry.taskIds.canvas_id && ids.canvas_sub_id === retry.taskIds.canvas_sub_id) fail('submission_unknown', 'review');
        cp.taskIds = { canvas_id: ids.canvas_id, canvas_sub_id: ids.canvas_sub_id }; cp.submission = 'accepted';
        await save('accepted', 'accepted');
      }
      if (!id(cp.itemId) || !id(cp.requestId)) fail('checkpoint_invalid', 'review');
      // requestId alone is not proof of acceptance. A response lost after exec
      // must be checked manually unless the document echoes the exact request.
      if (!id(cp.taskIds?.canvas_id) || !id(cp.taskIds?.canvas_sub_id)) {
        const item = await read(); checkNode(item);
        const info = item.asset?.gen_task_info || {};
        if (info.request_id !== cp.requestId || !id(info.extras?.canvas_id) || !id(info.extras?.canvas_sub_id)) fail('submission_unknown', 'review');
        if (retry && info.extras.canvas_id === retry.taskIds.canvas_id && info.extras.canvas_sub_id === retry.taskIds.canvas_sub_id) fail('submission_unknown', 'review');
        cp.taskIds = { canvas_id: info.extras.canvas_id, canvas_sub_id: info.extras.canvas_sub_id }; cp.submission = 'accepted';
        await save('accepted', 'accepted');
      }
      let lastPercent;
      for (;;) {
        await guard(); const item = await read(); checkNode(item);
        const info = item.asset?.gen_task_info || {}, extras = info.extras || {};
        if (extras.canvas_id && extras.canvas_id !== cp.taskIds.canvas_id || extras.canvas_sub_id && extras.canvas_sub_id !== cp.taskIds.canvas_sub_id) fail('identity_mismatch', 'review');
        if (!extras.canvas_id || !extras.canvas_sub_id) {
          if (now() >= cp.deadlineAt) fail('transport_timeout');
          await save('generating', cp.stage === 'received' ? 'received' : 'accepted'); await sleep(3000); continue;
        }
        if (info.request_id && info.request_id !== cp.requestId) fail('identity_mismatch', 'review');
        const taskCode = numericCode(info.code);
        const diagnostic = safeDiagnostic({ stage: 'generation_poll', assetStatus: item.asset.status, taskCode, assetCode: numericCode(item.asset.code) });
        if (info.code != null && taskCode === undefined) fail('protocol_unavailable', 'attention', diagnostic);
        if (taskCode != null && taskCode !== 0 || item.asset.status === 3) fail('generation_failed', 'failed', diagnostic);
        if (item.asset.status === 2) {
          const mediaUrl = await resultUrl(item.asset.video_info || {});
          if (mediaUrl) { await save('downloading', 'received'); return { mediaUrl, mime: 'video/mp4', checkpoint: cp }; }
        }
        if (now() >= cp.deadlineAt) fail('transport_timeout');
        await save('generating', cp.stage === 'received' ? 'received' : 'accepted');
        if (typeof options.observeProgress === 'function' && typeof options.onGenerationProgress === 'function') {
          let percent;
          try { percent = await options.observeProgress(JSON.parse(JSON.stringify(cp))); } catch { /* Optional read-only observer. */ }
          await guard();
          if (typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 100 && (lastPercent == null || percent > lastPercent)) {
            try { await options.onGenerationProgress(percent, JSON.parse(JSON.stringify(cp))); lastPercent = percent; } catch { /* Keep polling the original task after a missed progress event. */ }
          }
        }
        await sleep(3000);
      }
    } catch (error) {
      if (error?.reason === 'stopped' || error?.code === 'stopped') throw error;
      const safeReasons = ['session_unavailable', 'protocol_unavailable', 'transport_timeout', 'storage_unknown', 'checkpoint_invalid'];
      const safe = error instanceof ProtocolError ? error : new ProtocolError(safeReasons.includes(error?.reason) ? error.reason : 'transport_timeout', 'attention', error?.diagnostic);
      if (safe.phase === 'review' && cp.stage === 'exec_intent') cp.submission = 'unknown';
      // The first terminal event must include its reason and diagnostics: the
      // server correctly refuses all later changes to an already-ended job.
      try { await save(safe.phase, cp.stage, { phase: safe.phase, reason: safe.reason, ...(safe.diagnostic ? { diagnostic: safe.diagnostic } : {}) }); } catch { /* The preceding intent remains durable; the host retries the same failure. */ }
      throw safe;
    }
  }
  // Self-contained for executeJavaScript / chrome.scripting.executeScript MAIN.
  // Only these four same-origin endpoints are callable; no site token is passed.
  async function pageRequest(action, input) {
    const invoke = async () => {
    const failure = (reason, extra = {}) => { const e = new Error(reason); Object.assign(e, { reason, code: reason, ...extra }); throw e; };
    if (location.origin !== 'https://www.doubao.com' || !/^\/chat(?:\/[\w-]+)?\/?$/.test(location.pathname)) failure('session_unavailable', { dispatched: false });
    const key = '__mojianCanvasProtocolV1'; let state = window[key];
    if (action === 'cancel') { if (state?.id === input.id && state.attempt === input.attempt) state.controller.abort(); return { ok: true }; }
    if (action === 'init') {
      if (state?.pending || state && (state.id !== input.id || state.attempt !== input.attempt)) failure('protocol_unavailable', { dispatched: false });
      if (!state) window[key] = { id: input.id, attempt: input.attempt, route: location.pathname, controller: new AbortController(), pending: false };
      else if (state.controller.signal.aborted) {
        if (state.route !== location.pathname) failure('session_unavailable', { dispatched: false });
        // Keep this original page's scoped SDK task/receipts for an explicit
        // continuation. Never transfer them to another job or page route.
        state.controller = new AbortController();
      }
      return { ok: true };
    }
    state = window[key];
    const guard = () => { if (!state || state.id !== input.id || state.attempt !== input.attempt || state.route !== location.pathname || state.controller.signal.aborted) failure('session_unavailable', { dispatched: false }); };
    guard();
    const paths = ['/creativity/canvas_workspace/doc/create', '/creativity/canvas_workspace/doc/get', '/creativity/canvas_workspace/doc/actions', '/creativity/canvas_workspace/tool/exec', '/alice/resource/register'];
    if (!['request', 'ready'].includes(action) || action === 'request' && (!paths.includes(input.path) || !input.body || typeof input.body !== 'object') || state.pending) failure('protocol_unavailable', { dispatched: false });
    if (!state.params) {
      const params = new URLSearchParams(), deadline = Date.now() + 45000;
      const allowed = ['aid', 'real_aid', 'device_id', 'device_platform', 'doubao_device_platform', 'doubao_pc_version', 'language', 'pc_version', 'pkg_type', 'region', 'sys_region', 'samantha_web', 'tea_uuid', 'tz_name', 'use-olympus-account', 'version_code', 'web_id', 'web_platform'];
      do {
        guard();
        for (const entry of performance.getEntriesByType('resource')) {
          let u; try { u = new URL(entry.name); } catch { continue; }
          if (u.origin !== location.origin || !/^\/(samantha|alice|chat|im|creativity)\//.test(u.pathname) || !u.searchParams.has('aid')) continue;
          for (const name of allowed) if (u.searchParams.has(name)) params.set(name, u.searchParams.get(name));
        }
        if (params.get('aid') && params.get('device_id')) break;
        if (Date.now() >= deadline) failure('protocol_unavailable', { dispatched: false });
        await new Promise(resolve => setTimeout(resolve, 300));
      } while (true);
      params.set('web_tab_id', crypto.randomUUID()); state.params = params;
    }
    guard();
    if (action === 'ready') return { ok: true };
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json', 'agw-js-conv': 'str' };
    const csrf = document.cookie.match(/(?:^|;\s*)passport_csrf_token=([^;]+)/); if (csrf) headers['x-tt-passport-csrf-token'] = csrf[1];
    state.pending = true;
    try {
      const response = await fetch(input.path + '?' + state.params, { method: 'POST', credentials: 'include', redirect: 'error', headers, body: JSON.stringify(input.body), signal: AbortSignal.any([state.controller.signal, AbortSignal.timeout(30000)]) });
      const text = await response.text(); guard();
      const diagnostic = { httpStatus: response.status };
      if (text.length > 8 * 1024 * 1024) failure('protocol_unavailable', { diagnostic });
      let packet; try { packet = JSON.parse(text); } catch { failure('protocol_unavailable', { diagnostic }); }
      if ((typeof packet?.code === 'number' || typeof packet?.code === 'string' && /^-?\d+$/.test(packet.code)) && Number.isSafeInteger(Number(packet.code))) diagnostic.businessCode = Number(packet.code);
      if (!response.ok) failure(response.status === 401 || response.status === 403 ? 'session_unavailable' : 'transport_timeout', { diagnostic });
      if (diagnostic.businessCode == null) failure('protocol_unavailable', { diagnostic });
      if (diagnostic.businessCode !== 0) failure('generation_failed', { rejected: true, diagnostic });
      if (!packet.data || typeof packet.data !== 'object') failure('protocol_unavailable', { diagnostic });
      return packet.data;
    } catch (error) {
      if (['session_unavailable', 'protocol_unavailable', 'generation_failed', 'transport_timeout'].includes(error?.reason)) throw error;
      failure('transport_timeout');
    } finally { state.pending = false; }
    };
    try {
      const value = await invoke();
      return input?.envelope ? { ok: true, value } : value;
    } catch (error) {
      if (!input?.envelope) throw error;
      const reasons = ['session_unavailable', 'protocol_unavailable', 'generation_failed', 'transport_timeout'];
      const diagnostic = {};
      if (Number.isInteger(error?.diagnostic?.httpStatus) && error.diagnostic.httpStatus >= 100 && error.diagnostic.httpStatus <= 599) diagnostic.httpStatus = error.diagnostic.httpStatus;
      if (Number.isSafeInteger(error?.diagnostic?.businessCode)) diagnostic.businessCode = error.diagnostic.businessCode;
      return { ok: false, reason: reasons.includes(error?.reason) ? error.reason : 'transport_timeout', rejected: error?.rejected === true, dispatched: error?.dispatched !== false, ...(Object.keys(diagnostic).length ? { diagnostic } : {}) };
    }
  }
  return { runJob, pageRequest, safeMediaUrl, validateMediaBytes, safeDiagnostic, safeFailure, ProtocolError, MEDIA_LIMIT };
});

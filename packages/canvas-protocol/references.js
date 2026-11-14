/* Shared reference contract and self-contained MAIN-world native SDK adapter.
 * Only verified resource identifiers leave the page; never signed media URLs. */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./upload-diagnostics.js') : root.CanvasUploadDiagnostics);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasProtocolReferences = api;
})(globalThis, function (uploadDiagnostics) {
  'use strict';
  const LIMITS = Object.freeze({ images: 10, videos: 1, imageBytes: 20 * 1024 * 1024, videoBytes: 100 * 1024 * 1024, chunkBytes: 512 * 1024 });
  const validId = value => typeof value === 'string' && /^[\w:-]{1,200}$/.test(value) && value !== '0';
  const validUri = value => typeof value === 'string' && /^tos-[\w-]+\/[\w./-]{1,1900}$/.test(value) && !value.includes('..');
  const invalid = () => { throw Object.assign(new Error('reference_invalid'), { reason: 'reference_invalid' }); };
  function validateReference(value) {
    if (!value || !validId(value.assetId) || !['image', 'video'].includes(value.kind) || !Number.isSafeInteger(value.size) || value.size <= 0 || value.size > LIMITS[value.kind + 'Bytes'] || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) invalid();
    if (!(value.kind === 'image' ? ['image/png', 'image/jpeg', 'image/webp'].includes(value.mime) : value.mime === 'video/mp4')) invalid();
    if (typeof value.name !== 'string' || !value.name || value.name.length > 255 || /[\\/\0]/.test(value.name)) invalid();
    if (value.md5 !== undefined && !/^[a-f0-9]{32}$/.test(value.md5)) invalid();
    if (value.referenceIndex !== undefined && (!Number.isSafeInteger(value.referenceIndex) || value.referenceIndex < 0 || value.referenceIndex > 10)) invalid();
    for (const key of ['width', 'height']) if (value[key] !== undefined && (!Number.isSafeInteger(value[key]) || value[key] <= 0)) invalid();
    return { assetId: value.assetId, kind: value.kind, name: value.name, mime: value.mime, size: value.size, sha256: value.sha256, ...(value.md5 ? { md5: value.md5 } : {}), ...(value.referenceIndex !== undefined ? { referenceIndex: value.referenceIndex } : {}), ...(value.width !== undefined ? { width: value.width } : {}), ...(value.height !== undefined ? { height: value.height } : {}) };
  }
  function validateReceipt(value, reference) {
    const ref = validateReference(reference);
    if (!value || value.assetId !== ref.assetId || value.sha256 !== ref.sha256 || !Number.isSafeInteger(value.width) || value.width <= 0 || value.width > 100000 || !Number.isSafeInteger(value.height) || value.height <= 0 || value.height > 100000 || ref.width !== undefined && value.width !== ref.width || ref.height !== undefined && value.height !== ref.height) invalid();
    if (value.referenceIndex !== undefined && (!Number.isSafeInteger(value.referenceIndex) || value.referenceIndex < 0 || value.referenceIndex > 10) || ref.referenceIndex !== undefined && value.referenceIndex !== ref.referenceIndex) invalid();
    const receipt = { assetId: ref.assetId, sha256: ref.sha256, ...(value.referenceIndex !== undefined ? { referenceIndex: value.referenceIndex } : {}), width: value.width, height: value.height };
    if (ref.kind === 'image') {
      if (!validUri(value.uri) || value.format !== ref.mime.slice(6) || value.vid != null && value.vid !== '' || value.codec != null && value.codec !== '' || value.duration != null && value.duration !== 0) invalid();
      Object.assign(receipt, { uri: value.uri, format: value.format });
    } else {
      if (typeof value.vid !== 'string' || !/^v[\w-]{1,127}$/.test(value.vid) || !Number.isFinite(value.duration) || value.duration <= 0 || value.duration > 86400 || value.format !== 'mp4' || value.uri != null && value.uri !== '') invalid();
      Object.assign(receipt, { vid: value.vid, duration: value.duration, format: value.format });
      if (value.codec !== undefined) { if (typeof value.codec !== 'string' || !/^[\w.,-]{1,64}$/.test(value.codec)) invalid(); receipt.codec = value.codec; }
    }
    if (value.phase !== undefined) { if (!['uploaded', 'register_intent', 'registered'].includes(value.phase)) invalid(); receipt.phase = value.phase; }
    if (value.phase === 'registered' && !validId(value.resourceId) || value.phase && value.phase !== 'registered' && value.resourceId != null && value.resourceId !== '') invalid();
    if (value.resourceId !== undefined) { if (!validId(value.resourceId)) invalid(); receipt.resourceId = value.resourceId; }
    return receipt;
  }
  function receiptRecord(job, checkpoint, reference, value) {
    if (!validId(job?.id) || !Number.isSafeInteger(job.attempt) || job.attempt < 1 || checkpoint?.jobId !== job.id || checkpoint.attempt !== job.attempt || !validId(checkpoint.workspaceId) || !validId(checkpoint.conversationId)) invalid();
    const ref = validateReference(reference), receipt = validateReceipt({ ...value, phase:'uploaded' }, ref);
    return { schemaVersion:1, jobId:job.id, attempt:job.attempt, sessionId:job.sessionId || '', workspaceId:checkpoint.workspaceId, conversationId:checkpoint.conversationId, reference:ref, receipt };
  }
  function cachedReceipt(record, job, checkpoint, reference) {
    if (!record) return;
    const expected = receiptRecord(job, checkpoint, reference, record.receipt);
    if (record.schemaVersion !== 1 || ['jobId','attempt','sessionId','workspaceId','conversationId'].some(key=>record[key] !== expected[key]) || JSON.stringify(validateReference(record.reference)) !== JSON.stringify(expected.reference)) invalid();
    return expected.receipt;
  }
  function orderedReferences(references) {
    if (!Array.isArray(references) || references.length > 11) invalid();
    const refs = references.map((ref, index) => validateReference({ ...ref, referenceIndex: index }));
    if (new Set(refs.map(ref => ref.assetId)).size !== refs.length || refs.filter(ref => ref.kind === 'image').length > LIMITS.images || refs.filter(ref => ref.kind === 'video').length > LIMITS.videos) invalid();
    return refs;
  }
  function validateReceipts(receipts, references) {
    const refs = orderedReferences(references);
    if (!Array.isArray(receipts) || receipts.length !== refs.length || new Set(receipts.map(receipt => receipt?.assetId)).size !== receipts.length) invalid();
    return refs.map(ref => validateReceipt(receipts.find(receipt => receipt?.assetId === ref.assetId), ref));
  }
  function buildPrompt(prompt, references) {
    const refs = orderedReferences(references);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) invalid();
    return prompt.replace(/\{\{ref\s+(\d+)\}\}/g, (_token, number) => {
      const index = Number(number); if (!Number.isSafeInteger(index) || index < 1 || index > refs.length) invalid(); return '{{ref:' + index + '}}';
    }).replace(/\{\{ref:(\d+)\}\}/g, (token, number) => { if (Number(number) < 1 || Number(number) > refs.length) invalid(); return token; });
  }
  function attachments(prompt, references, receipts) {
    const refs = orderedReferences(references), values = validateReceipts(receipts, refs), text = buildPrompt(prompt, refs);
    return refs.map((ref, index) => {
      const value = values[index], placeholder = '{{ref:' + (index + 1) + '}}';
      return ref.kind === 'image'
        ? { attachment_type: 1, image: { uri: value.uri, width: value.width, height: value.height }, ...(text.includes(placeholder) ? { prompt_placeholder: placeholder } : {}) }
        : { attachment_type: 2, video: { vid: value.vid }, prompt_placeholder: placeholder };
    });
  }
  function buildRegistration(reference, receipt, job) {
    const ref = validateReference(reference), value = validateReceipt(receipt, ref);
    if (!validId(job?.id) || !Number.isSafeInteger(job.attempt) || job.attempt < 0) invalid();
    const identifier = 'mojian-canvas:' + job.id + ':' + job.attempt + ':' + ref.assetId;
    const resource = ref.kind === 'image'
      ? { uri: value.uri, resource_type: 2, meta: { image_meta: { data: { md5: ref.md5 || '', identifier }, parse_extra: {}, image_info: { width: value.width, height: value.height, format: value.format, size: ref.size, file_name: ref.name } } } }
      : { uri: 'vod://doubao_user_video/' + value.vid, resource_type: 4, meta: { video_meta: { vid: value.vid, custom_video_meta: { file_name: ref.name, identifier, duration_ms: Math.round(value.duration * 1000), size_byte: ref.size, format: value.format, ...(value.codec ? { codec: value.codec } : {}), width: value.width, height: value.height } } } };
    return { tenant_id: '5', scene_id: '148', resource_list: [resource] };
  }

  // No closed-over module variables: serialized into Electron / Chrome MAIN.
  async function pageReference(action, input) {
    const failed = (reason, dispatched = false, diagnostic) => ({ ok: false, reason, dispatched, ...(diagnostic ? { diagnostic } : {}) });
    const validId = value => typeof value === 'string' && /^[\w:-]{1,200}$/.test(value) && value !== '0';
    const state = window.__mojianCanvasProtocolV1;
    const tools = window.__mojianCanvasUploadDiagnosticsV1;
    const inScope = () => location.origin === 'https://www.doubao.com' && /^\/chat(?:\/[\w-]+)?\/?$/.test(location.pathname) && state && state === window.__mojianCanvasProtocolV1 && state.id === input?.id && state.attempt === input?.attempt && state.route === location.pathname && !state.controller.signal.aborted;
    if (!inScope()) return failed('page_changed');
    if(tools?.version!==1||typeof tools.capture!=='function'||typeof tools.probe!=='function')return failed('reference_upload_unavailable');
    const guard = () => { if (!inScope()) throw new Error('page_changed'); };
    const store = state.referenceUploads ||= Object.create(null);
    let entry = validId(input?.requestId) ? store[input.requestId] : undefined;
    const snapshot = value => value ? { ok: value.phase !== 'failed' && value.phase !== 'unknown', phase: value.phase, received: value.received, ...(value.receipt ? { receipt: { ...value.receipt } } : {}), ...(value.diagnostic ? { diagnostic: { ...value.diagnostic } } : {}), ...(value.reason ? { reason: value.reason, dispatched: value.dispatched } : {}) } : { ok: true, phase: 'unknown' };
    const release = value => { value.chunks = []; value.received = 0; delete value.file; delete value.decoded; };
    const note = (value, uploadState, detail = {}) => {
      const diagnostic={stage:'reference_upload',referenceIndex:value.reference.referenceIndex,uploadState,uploadRevision:value.recoveryRevision||0,...detail};
      diagnostic.uploadError ||= ({upload_timeout:'timeout',upload_aborted:'cancelled',receipt_shape:'result',receipt_dimensions:'result'})[uploadState];
      const observation=tools.observation({referenceIndex:diagnostic.referenceIndex,revision:diagnostic.uploadRevision,state:uploadState,stage:detail.uploadStage,httpStatus:detail.httpStatus,code:detail.uploadCode,error:diagnostic.uploadError,sdkStatus:detail.uploadSdkStatus});
      value.uploadHistory ||= [];
      if(observation){if(!value.uploadFirst&&tools.isFailure(uploadState))value.uploadFirst=observation;if(JSON.stringify(value.uploadHistory.at(-1))!==JSON.stringify(observation))value.uploadHistory.push(observation);value.uploadHistory=value.uploadHistory.slice(-8);}
      value.diagnostic={...diagnostic,...(value.uploadFirst?{uploadFirst:value.uploadFirst}:{}),uploadHistory:value.uploadHistory};
    };
    const terminal = (value, reason, phase = 'failed', uploadState, code, detail = {}) => {
      value.phase = phase; value.reason = reason; release(value);
      if (uploadState) { const number = typeof code === 'string' && /^-?\d+$/.test(code) ? Number(code) : code;note(value,uploadState,{...detail,...(Number.isSafeInteger(number)?{uploadCode:number}:{})}); }
    };
    // The SDK's return value is only an opaque, page-local cancellation handle.
    // Its type/presence proves neither success nor failure. Never cancel without
    // a specific handle: some SDK versions treat an empty argument as cancel-all.
    const cancelUpload = value => { if (value.sdkKey == null) return; try { value.uploader?.getInstance().cancel(value.sdkKey); } catch { /* Keep the original intent tombstone. */ } };
    const md5 = bytes => {
      // RFC 1321; the source bytes were independently SHA-256 verified first.
      const words = new Uint32Array((((bytes.length + 8) >>> 6) + 1) * 16);
      for (let i = 0; i < bytes.length; i++) words[i >>> 2] |= bytes[i] << ((i & 3) * 8);
      words[bytes.length >>> 2] |= 0x80 << ((bytes.length & 3) * 8); words[words.length - 2] = (bytes.length * 8) >>> 0; words[words.length - 1] = Math.floor(bytes.length / 0x20000000);
      const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
      const constants = Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0);
      let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
      for (let block = 0; block < words.length; block += 16) {
        let aa = a, bb = b, cc = c, dd = d;
        for (let i = 0; i < 64; i++) {
          const round = i >>> 4;
          const f = round === 0 ? (bb & cc) | (~bb & dd) : round === 1 ? (dd & bb) | (~dd & cc) : round === 2 ? bb ^ cc ^ dd : cc ^ (bb | ~dd);
          const index = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
          const sum = (aa + f + constants[i] + words[block + index]) | 0;
          const shift = shifts[round * 4 + (i & 3)], next = (bb + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
          aa = dd; dd = cc; cc = bb; bb = next;
        }
        a = (a + aa) | 0; b = (b + bb) | 0; c = (c + cc) | 0; d = (d + dd) | 0;
      }
      return [a, b, c, d].map(word => [0, 8, 16, 24].map(shift => ((word >>> shift) & 255).toString(16).padStart(2, '0')).join('')).join('');
    };
    const getUploader = async kind => {
      if (!['image', 'video'].includes(kind)) throw new Error('reference_invalid');
      try {
      let runtime;
      const names = Object.getOwnPropertyNames(window).filter(name => /^(?:webpackChunk|rspackChunk|__LOADABLE_LOADED_CHUNKS__)/.test(name));
      for (const name of names.slice(0, 32)) {
        try {
          const loader = Reflect.get(window, name);
          if (!loader || typeof loader.push !== 'function' || loader.push === Array.prototype.push) continue;
          loader.push([['mojian-reference-' + crypto.randomUUID()], {}, value => { if (value?.m) runtime = value; }]);
          if (runtime?.m) break;
        } catch { /* Unrelated runtime candidates are ignored. */ }
      }
      if (!runtime?.m) throw new Error('reference_upload_unavailable');
      const markers = ['serviceContainer', 'resourceStore', 'chat-ioc-manager: cannot bind empty service'];
      const matches = Object.keys(runtime.m).filter(key => typeof runtime.m[key] === 'function' && markers.every(marker => String(runtime.m[key]).includes(marker)));
      if (matches.length !== 1) throw new Error('reference_upload_unavailable');
      const getService = runtime(matches[0])?.a;
      if (typeof getService !== 'function') throw new Error('reference_upload_unavailable');
      const service = await getService('attachmentUploadStoreService'); guard();
      if (typeof service?.getUploader !== 'function') throw new Error('reference_upload_unavailable');
      const uploader = await service.getUploader(kind); guard();
      if (typeof uploader?.upload !== 'function' || typeof uploader?.getInstance !== 'function' || typeof uploader.getInstance()?.cancel !== 'function') throw new Error('reference_upload_unavailable');
      return uploader;
      } catch (error) {
        if (error?.message === 'page_changed') throw error;
        throw new Error('reference_upload_unavailable');
      }
    };
    try {
      if (action === 'ready') { await getUploader(input.kind || input.reference?.kind); return { ok: true, phase: 'ready' }; }
      if (!validId(input.requestId)) return failed('reference_invalid');
      if (action === 'inspect') return snapshot(entry);
      if (action === 'dispose') {
        if (!entry) return { ok: true, phase: 'unknown' };
        if (entry.dispatched) { if (entry.phase !== 'uploaded') { entry.cancelled = true; terminal(entry, 'reference_upload_unknown', 'unknown', 'upload_aborted'); cancelUpload(entry); } }
        else { release(entry); entry.phase = 'disposed'; }
        entry.finish?.(); return snapshot(entry);
      }
      if (action === 'begin') {
        if (entry) {
          if (!input.reference || ['assetId', 'kind', 'referenceIndex', 'mime', 'name', 'size', 'sha256', 'md5', 'width', 'height'].some(key => input.reference[key] !== entry.reference[key])) return failed('reference_invalid', entry.dispatched);
          return snapshot(entry);
        }
        const ref = input.reference;
        if (!ref || !validId(ref.assetId) || !['image', 'video'].includes(ref.kind) || !Number.isSafeInteger(ref.referenceIndex) || ref.referenceIndex < 0 || ref.referenceIndex > 10 || !Number.isSafeInteger(ref.size) || ref.size <= 0 || ref.size > (ref.kind === 'image' ? 20 : 100) * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(ref.sha256 || '') || ref.md5 !== undefined && !/^[a-f0-9]{32}$/.test(ref.md5) || !(ref.kind === 'image' ? ['image/png', 'image/jpeg', 'image/webp'].includes(ref.mime) : ref.mime === 'video/mp4') || typeof ref.name !== 'string' || !ref.name || ref.name.length > 255 || /[\\/\0]/.test(ref.name)) return failed('reference_invalid');
        if (Object.keys(store).length >= 11 || Object.values(store).some(value => ['receiving', 'validating', 'validated', 'prepared', 'uploading'].includes(value.phase))) return failed('reference_upload_unknown');
        if (Object.values(store).some(value => value.reference.assetId === ref.assetId)) return failed('reference_upload_unknown');
        if (Object.values(store).filter(value => value.reference.kind === ref.kind).length >= (ref.kind === 'image' ? 10 : 1)) return failed('reference_invalid');
        // A permit used for an earlier file cannot continue this new file.
        // Only a later explicit owner action advances beyond this watermark.
        const recoveryRevision = input.recoveryRevision ?? 0;
        if (!Number.isSafeInteger(recoveryRevision) || recoveryRevision < 0) return failed('reference_invalid');
        entry = store[input.requestId] = { reference: { ...ref }, recoveryRevision, phase: 'receiving', chunks: [], received: 0, dispatched: false };
        return snapshot(entry);
      }
      if (action === 'recover') {
        if (!entry) return { ok:true, phase:'unknown', diagnostic:{ stage:'reference_upload', referenceIndex:input.reference?.referenceIndex, uploadState:'receipt_unavailable' } };
        const ref = input.reference;
        if (!ref || ['assetId','referenceIndex','sha256','mime','size','kind','name','width','height','md5'].some(key=>ref[key] !== entry.reference[key])) return failed('reference_invalid');
        if (entry.phase === 'uploaded') return snapshot(entry);
        // This nonce is issued only by the authenticated manual continue API.
        // Resume the original SDK handle, never call upload/addImageFile again.
        if (Number.isSafeInteger(input.recoveryRevision) && input.recoveryRevision > (entry.recoveryRevision || 0) && (tools.isFailure(entry.diagnostic?.uploadState)||entry.diagnostic?.uploadState==='resume_active')) {
          entry.recoveryRevision = input.recoveryRevision;
          note(entry,'resume_requested');
          if(entry.cancelled||typeof entry.resume!=='function'||entry.sdkKey==null){terminal(entry,'reference_upload_unknown','unknown',entry.cancelled?'resume_blocked':'resume_unsupported');return snapshot(entry);}
          const original=tools.probe(entry.uploader,entry.sdkKey,entry.sdkBinding);
          if(original.state==='paused')await entry.resume();
          else if(original.state==='resume_active') {note(entry,'resume_active',original);if(entry.phase==='uploading'&&entry.waiting)await entry.waiting;}
          else terminal(entry,'reference_upload_unknown','unknown',original.state,undefined,original);
        }
        return snapshot(entry);
      }
      if (!entry) return { ok: true, phase: 'unknown' };
      if (action === 'append') {
        if (entry.phase !== 'receiving') return snapshot(entry);
        if (!Number.isSafeInteger(input.offset) || input.offset !== entry.received || typeof input.data !== 'string' || !input.data.length || input.data.length > 699052 || input.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.data)) { terminal(entry, 'reference_invalid'); return snapshot(entry); }
        let raw; try { raw = atob(input.data); } catch { terminal(entry, 'reference_invalid'); return snapshot(entry); }
        if (!raw.length || raw.length > 512 * 1024 || entry.received + raw.length > entry.reference.size) { terminal(entry, 'reference_invalid'); return snapshot(entry); }
        entry.chunks.push(Uint8Array.from(raw, char => char.charCodeAt(0))); entry.received += raw.length; return snapshot(entry);
      }
      if (action !== 'start' && action !== 'prepare') return failed('reference_invalid');
      if (action === 'prepare') {
      if (entry.phase === 'validated') {
        const uploader = await getUploader(entry.reference.kind); guard();
        if (entry.phase === 'validated') { entry.uploader = uploader; entry.phase = 'prepared'; }
        return snapshot(entry);
      }
      if (entry.phase !== 'receiving') return snapshot(entry);
      if (entry.received !== entry.reference.size) { terminal(entry, 'reference_invalid'); return snapshot(entry); }
      entry.phase = 'validating';
      const ref = entry.reference, file = new File(entry.chunks, ref.name, { type: ref.mime }); release(entry);
      const bytes = new Uint8Array(await file.arrayBuffer()); guard();
      const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join(''); guard();
      if (digest !== ref.sha256 || file.size !== ref.size) throw new Error('reference_invalid');
      const actualMd5 = md5(bytes); if (ref.md5 && actualMd5 !== ref.md5) throw new Error('reference_invalid');
      const signature = ref.mime === 'image/png' ? bytes[0] === 137 && String.fromCharCode(...bytes.subarray(1, 4)) === 'PNG' : ref.mime === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 : ref.mime === 'image/webp' ? String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP' : String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp';
      if (!signature) throw new Error('reference_invalid');
      let decoded;
      if (ref.kind === 'image') {
        const bitmap = await createImageBitmap(file); try { decoded = { width: bitmap.width, height: bitmap.height }; } finally { bitmap.close(); }
      } else {
        decoded = await new Promise((resolve, reject) => {
          const video = document.createElement('video'), url = URL.createObjectURL(file);
          const finish = (value, error) => { clearTimeout(timer); video.onloadedmetadata = video.onerror = null; video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); error ? reject(new Error('reference_invalid')) : resolve(value); };
          const timer = setTimeout(() => finish(null, true), 15000);
          video.preload = 'metadata'; video.onloadedmetadata = () => finish({ width: video.videoWidth, height: video.videoHeight, duration: video.duration }); video.onerror = () => finish(null, true); video.src = url;
        });
      }
      guard();
      if (entry.phase !== 'validating') return snapshot(entry);
      if (!Number.isSafeInteger(decoded.width) || decoded.width <= 0 || !Number.isSafeInteger(decoded.height) || decoded.height <= 0 || ref.width !== undefined && ref.width !== decoded.width || ref.height !== undefined && ref.height !== decoded.height || ref.kind === 'video' && (!Number.isFinite(decoded.duration) || decoded.duration <= 0)) throw new Error('reference_invalid');
      entry.file = file; entry.decoded = decoded; entry.phase = 'validated';
      const uploader = await getUploader(ref.kind); guard(); if (entry.phase !== 'validated') return snapshot(entry);
      entry.uploader = uploader; entry.phase = 'prepared';
      return snapshot(entry);
      }
      if (entry.phase !== 'prepared') return snapshot(entry);
      const ref = entry.reference, decoded = entry.decoded, uploader = entry.uploader;
      let file = entry.file;
      if (!file || !decoded || !uploader) { terminal(entry, 'reference_upload_unknown', 'unknown', 'receipt_unavailable'); return snapshot(entry); }
      entry.phase = 'uploading'; entry.dispatched = true; delete entry.file; delete entry.decoded;
      const samePage = () => state === window.__mojianCanvasProtocolV1 && state.id === input.id && state.attempt === input.attempt && location.origin === 'https://www.doubao.com' && state.route === location.pathname;
      const complete = event => {
        if (entry.cancelled || entry.phase === 'uploaded' || !samePage()) return;
        const result = event?.uploadResult;
        const value = ref.kind === 'image' ? { uri: result?.ImageUri, width: result?.ImageWidth, height: result?.ImageHeight, format: ref.mime.slice(6) } : { vid: result?.Vid, width: result?.VideoMeta?.Width, height: result?.VideoMeta?.Height, duration: result?.VideoMeta?.Duration, format: result?.VideoMeta?.Format, ...(result?.VideoMeta?.Codec !== undefined ? { codec: result.VideoMeta.Codec } : {}) };
        const validResource = ref.kind === 'image' ? typeof value.uri === 'string' && /^tos-[\w-]+\/[\w./-]{1,1900}$/.test(value.uri) && !value.uri.includes('..') : typeof value.vid === 'string' && /^v[\w-]{1,127}$/.test(value.vid) && Number.isFinite(value.duration) && value.duration > 0 && Math.abs(value.duration - decoded.duration) <= Math.max(0.25, decoded.duration * 0.01) && value.format === 'mp4' && (value.codec === undefined || typeof value.codec === 'string' && /^[\w.,-]{1,64}$/.test(value.codec));
        if (!validResource) terminal(entry, 'reference_upload_unknown', 'unknown', 'receipt_shape');
        else if (value.width !== decoded.width || value.height !== decoded.height) terminal(entry, 'reference_upload_unknown', 'unknown', 'receipt_dimensions');
        else { entry.receipt = { assetId: ref.assetId, referenceIndex: ref.referenceIndex, sha256: ref.sha256, phase: 'uploaded', ...value }; entry.phase = 'uploaded'; delete entry.reason; delete entry.sdkBinding; delete entry.resume; if(entry.uploadHistory?.length)note(entry,'upload_completed');else delete entry.diagnostic; }
        entry.finish?.();
      };
      const failedUpload = (code, uploadState = 'sdk_error', detail = {}) => {
        if (entry.cancelled || entry.phase !== 'uploading') return;
        terminal(entry, 'reference_upload_unknown', 'unknown', uploadState, code, detail);
        // Retain the original SDK handle for a later explicit continuation.
        entry.finish?.();
      };
      const wait = resume => new Promise(resolve => {
        entry.phase = 'uploading'; delete entry.reason; delete entry.diagnostic;
        let done = false;
        const signal = state.controller.signal;
        const finish = () => { if (done) return; done = true; clearTimeout(timer); signal.removeEventListener('abort', abort); if (entry.finish === finish) delete entry.finish; resolve(); };
        entry.finish = finish;
        const abort = () => { if (entry.phase !== 'uploaded') { entry.cancelled = true; terminal(entry, 'reference_upload_unknown', 'unknown', 'upload_aborted'); cancelUpload(entry); } finish(); };
        const timer = setTimeout(() => {
          if (entry.phase === 'uploaded') { finish(); return; }
          terminal(entry, 'reference_upload_unknown', 'unknown', 'upload_timeout');
          if (entry.sdkKey != null && typeof uploader.pause === 'function' && typeof uploader.resume === 'function') {
            try { Promise.resolve(uploader.pause(entry.sdkKey)).catch(() => { entry.cancelled = true; cancelUpload(entry); }); }
            catch { entry.cancelled = true; cancelUpload(entry); }
          } else { entry.cancelled = true; cancelUpload(entry); }
          finish();
        }, 180000); signal.addEventListener('abort', abort, { once:true });
        try {
          const originalFile=file;
          const task = resume ? uploader.resume(entry.sdkKey) : uploader.upload(file, { complete, error:event=>{const detail=tools.capture(event);failedUpload(detail.uploadCode,detail.uploadState||'sdk_error',detail);} });
          file = undefined;
          Promise.resolve(task).then(key => {
            if (!resume) {entry.sdkKey=key;if(entry.phase!=='uploaded')entry.sdkBinding=tools.binding(uploader,key,originalFile);}
            else if(entry.phase==='uploading') {
              const current=tools.probe(uploader,entry.sdkKey,entry.sdkBinding);
              if(current.state==='resume_active')note(entry,'resume_started',current);
              else {terminal(entry,'reference_upload_unknown','unknown',current.state==='paused'?'resume_noop':current.state,undefined,current);finish();}
            }
            if (entry.cancelled && entry.phase !== 'uploaded') cancelUpload(entry);
          }, () => failedUpload(undefined, 'sdk_rejected'));
        } catch { failedUpload(undefined, 'sdk_rejected'); }
      });
      entry.resume = typeof uploader.resume === 'function' ? () => (entry.waiting = wait(true)) : undefined;
      entry.waiting = wait(false); await entry.waiting;
      return snapshot(entry);
    } catch (error) {
      const reason = ['reference_invalid', 'reference_upload_unavailable', 'page_changed'].includes(error?.message) ? error.message : entry?.dispatched ? 'reference_upload_unknown' : 'reference_invalid';
      if (entry && !['uploaded', 'disposed'].includes(entry.phase) && !(reason === 'reference_upload_unavailable' && entry.phase === 'validated')) terminal(entry, reason, entry.dispatched ? 'unknown' : 'failed');
      return failed(reason, entry?.dispatched === true, entry?.diagnostic);
    }
  }
  return { pageReference, installUploadDiagnostics:uploadDiagnostics.install, safeUploadDiagnostic:uploadDiagnostics.sanitize, mergeUploadDiagnostic:uploadDiagnostics.merge, sameUploadDiagnostic:uploadDiagnostics.equal, validateReference, validateReceipt, receiptRecord, cachedReceipt, validateReceipts, buildPrompt, attachments, buildRegistration, LIMITS };
});

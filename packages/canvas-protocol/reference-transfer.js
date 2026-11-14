(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./references.js') : root.CanvasProtocolReferences);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasReferenceTransfer = api;
})(globalThis, function (references) {
  'use strict';
  const CHUNK = 512 * 1024;
  // Only bounded file chunks cross MAIN; website credentials stay in this worker.
  async function uploadReference({ worker, job, reference, requestId, page, authorize, record, observe, guard = async () => {} }) {
    const checked = async (action, input = {}) => {
      const result = await page(action, { requestId, reference, ...input });
      if (!result?.ok) {if(result?.diagnostic&&observe)result.diagnostic=await observe(result.diagnostic);throw Object.assign(Error(result?.reason || 'reference_upload_unavailable'), { reason: result?.reason || 'reference_upload_unavailable', diagnostic:result?.diagnostic });}
      return result;
    };
    await guard(); await checked('ready', { kind: reference.kind });
    const bytes = await worker.reference(job.id, job.attempt, reference);
    await guard(); await checked('begin', { recoveryRevision:job.referenceRecovery || 0 });
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      let binary = ''; const chunk = bytes.subarray(offset, offset + CHUNK);
      for (let pos = 0; pos < chunk.length; pos += 16384) binary += String.fromCharCode(...chunk.subarray(pos, pos + 16384));
      await checked('append', { offset, data: btoa(binary) });
    }
    const prepared = await checked('prepare');
    if (prepared.phase !== 'prepared') throw Object.assign(Error('reference_upload_unavailable'), { reason: 'reference_upload_unavailable' });
    await guard(); await authorize(); await guard();
    const result = await checked('start');
    if (result.phase !== 'uploaded' || !result.receipt) throw Object.assign(Error('reference_upload_unknown'), { reason: 'reference_upload_unknown' });
    // Journal the verified acknowledgement before a later guard/network read
    // can fail. It remains bound to this original task, session and workspace.
    if (record) {
      const receipt = references.validateReceipt(result.receipt, reference);
      try { await record(receipt); } catch { throw Object.assign(Error('storage_unknown'), { reason:'storage_unknown' }); }
    }
    if(result.diagnostic&&observe)await observe(result.diagnostic);
    await guard();
    return result.receipt;
  }
  async function recoverReference({ job, reference, requestId, page, read, record, observe, guard = async () => {} }) {
    await guard();
    let receipt;
    try { receipt = await read?.(); } catch { throw Object.assign(Error('storage_unknown'), { reason:'storage_unknown' }); }
    if (receipt) { references.validateReceipt(receipt, reference); await guard(); return receipt; }
    const result = await page('recover', { requestId, reference, recoveryRevision:job.referenceRecovery || 0 });
    if (!result?.ok || result.phase !== 'uploaded' || !result.receipt) {if(result?.diagnostic&&observe)result.diagnostic=await observe(result.diagnostic);throw Object.assign(Error('reference_upload_unknown'), { reason:'reference_upload_unknown', diagnostic:result?.diagnostic || { stage:'reference_upload', referenceIndex:reference.referenceIndex, uploadState:'receipt_unavailable' } });}
    receipt = references.validateReceipt(result.receipt, reference);
    try { await record?.(receipt); } catch { throw Object.assign(Error('storage_unknown'), { reason:'storage_unknown' }); }
    if(result.diagnostic&&observe)await observe(result.diagnostic);
    await guard(); return receipt;
  }
  return { uploadReference, recoverReference, CHUNK };
});

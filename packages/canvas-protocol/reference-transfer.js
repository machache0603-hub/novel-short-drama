(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasReferenceTransfer = api;
})(globalThis, function () {
  'use strict';
  const CHUNK = 512 * 1024;
  // Only bounded file chunks cross MAIN; website credentials stay in this worker.
  async function uploadReference({ worker, job, reference, requestId, page, authorize, guard = async () => {} }) {
    const checked = async (action, input = {}) => {
      const result = await page(action, { requestId, reference, ...input });
      if (!result?.ok) throw Object.assign(Error(result?.reason || 'reference_upload_unavailable'), { reason: result?.reason || 'reference_upload_unavailable' });
      return result;
    };
    await guard(); await checked('ready', { kind: reference.kind });
    const bytes = await worker.reference(job.id, job.attempt, reference);
    await guard(); await checked('begin');
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      let binary = ''; const chunk = bytes.subarray(offset, offset + CHUNK);
      for (let pos = 0; pos < chunk.length; pos += 16384) binary += String.fromCharCode(...chunk.subarray(pos, pos + 16384));
      await checked('append', { offset, data: btoa(binary) });
    }
    const prepared = await checked('prepare');
    if (prepared.phase !== 'prepared') throw Object.assign(Error('reference_upload_unavailable'), { reason: 'reference_upload_unavailable' });
    await guard(); await authorize(); await guard();
    const result = await checked('start'); await guard();
    if (result.phase !== 'uploaded' || !result.receipt) throw Object.assign(Error('reference_upload_unknown'), { reason: 'reference_upload_unknown' });
    return result.receipt;
  }
  return { uploadReference, CHUNK };
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createReceiver, receiverDiagnostic } = require('../scripts/guest-receiver.cjs');
async function fixture(t, fetch) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'guest-receiver-')); t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const identity = { jobId: 'cv_guest_original', attempt: 1 };
  await fs.writeFile(path.join(directory, 'job.json'), JSON.stringify({ id: identity.jobId, attempt: identity.attempt }));
  await fs.writeFile(path.join(directory, 'checkpoint.json'), JSON.stringify({ schemaVersion: 1, jobId: identity.jobId, attempt: 1, stage: 'received', submission: 'accepted', conversationId: 'conversation', workspaceId: 'workspace', itemId: 'item', requestId: 'request', taskIds: { canvas_id: 'canvas', canvas_sub_id: 'sub' } }));
  return { directory, identity, receiver: createReceiver({ directory, session: { fetch }, BrowserWindow: class {} }) };
}
test('the main-process receiver saves only a fixed original filename after identity verification', async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return new Response(Buffer.from('0000ftypisom00000000000000'), { headers: { 'content-type': 'video/mp4' } }); });
  const result = await f.receiver.receiveOriginal({ ...f.identity, mediaUrl: 'https://media.doubaocdn.com/original.mp4?lr=unwatermarked', file: '../outside', module: 'node:child_process' });
  assert.equal(result.ok, true); assert.equal(result.value.file, 'result.mp4'); assert.equal(calls, 1);
  assert.equal((await fs.readFile(path.join(f.directory, 'result.mp4'))).subarray(4, 8).toString(), 'ftyp');
  assert.equal((await f.receiver.receiveOriginal({ ...f.identity, attempt: 2, mediaUrl: 'https://media.doubaocdn.com/a' })).reason, 'checkpoint_invalid');
  assert.equal(calls, 1);
});
test('HTTP and signature failures preserve only safe receiver diagnostics', async t => {
  const denied = await fixture(t, async () => new Response('private Cookie=secret', { status: 403 }));
  const response = await denied.receiver.receiveOriginal({ ...denied.identity, mediaUrl: 'https://media.doubaocdn.com/original.mp4' });
  assert.equal(response.ok, false); assert.deepEqual(response.diagnostic, { stage: 'media_fetch', failure: 'media_download_failed', httpStatus: 403 });
  assert.equal(JSON.stringify(response).includes('secret'), false);
  const invalid = await fixture(t, async () => new Response('<html>not video</html>'));
  const signature = await invalid.receiver.receiveOriginal({ ...invalid.identity, mediaUrl: 'https://media.doubaocdn.com/original.mp4' });
  assert.equal(signature.diagnostic.failure, 'media_signature_invalid'); assert.equal(signature.diagnostic.stage, 'media_validate');
});
test('metadata bridge uses the fixed saved original and hides arbitrary renderer errors', async t => {
  const f = await fixture(t, async () => new Response(Buffer.from('0000ftypisom00000000000000')));
  await f.receiver.receiveOriginal({ ...f.identity, mediaUrl: 'https://media.doubaocdn.com/original.mp4' });
  let target, closed = false;
  class Viewer {
    constructor(options) { assert.equal(options.webPreferences.nodeIntegration, false); assert.equal(options.webPreferences.sandbox, true); this.webContents = { setWindowOpenHandler() {}, executeJavaScript: async () => ({ width: 1280, height: 720, duration: 5, readyState: 4, currentTime: 0.5, frameDecoded: true }), capturePage: async () => ({ isEmpty: () => false, toPNG: () => Buffer.from('isolated frame fixture') }) }; }
    async loadFile(file) { target = file; }
    isDestroyed() { return false; }
    close() { closed = true; }
  }
  const receiver = createReceiver({ directory: f.directory, session: {}, BrowserWindow: Viewer });
  const result = await receiver.inspectOriginal({ ...f.identity, file: 'C:/private.txt' });
  assert.equal(result.ok, true); assert.equal(result.value.duration, 5); assert.equal(result.value.frameDecoded, true); assert.equal(result.value.frame, 'frame.png'); assert.equal(target, path.join(f.directory,'player.html')); assert.equal(closed, true);
  const html = await fs.readFile(target,'utf8'); assert.ok(html.includes('src="./result.mp4"')); assert.equal(html.includes('C:/private.txt'),false);
  assert.equal((await fs.stat(path.join(f.directory,'frame.png'))).isFile(),true);
  assert.deepEqual(receiverDiagnostic({ stage: 'media_fetch', failure: 'media_download_failed', httpStatus: 403, body: 'private' }), { stage: 'media_fetch', failure: 'media_download_failed', httpStatus: 403 });
});
test('playback diagnostics preserve fixed numeric states without URL or error text', () => {
  assert.deepEqual(receiverDiagnostic({stage:'media_metadata',failure:'metadata_unavailable',videoPresent:true,mediaErrorCode:4,readyState:0,networkState:3,playbackStarted:false,frameDecoded:false,src:'file:///private',error:'secret'}),{stage:'media_metadata',failure:'metadata_unavailable',videoPresent:true,playbackStarted:false,frameDecoded:false,mediaErrorCode:4,readyState:0,networkState:3});
});

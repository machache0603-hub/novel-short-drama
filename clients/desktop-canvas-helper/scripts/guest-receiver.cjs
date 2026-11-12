'use strict';
// Loaded only by the dedicated Electron main process. The public functions
// accept a task identity, never module paths, local filenames or arbitrary JS.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const core = require('../../../packages/canvas-protocol/core.js');
const { downloadMedia, saveMedia } = require('../app/media.cjs');

function receiveFailure(error, stage, httpStatus, observation) {
  const failures = new Set(['media_origin_rejected', 'media_download_failed', 'media_too_large', 'media_redirect_limit', 'media_content_conflict']);
  let failure = failures.has(error?.message) ? error.message : stage === 'media_metadata' ? 'metadata_unavailable' : stage === 'media_save' ? 'media_storage_failed' : 'media_receive_failed';
  if (error?.reason === 'download_failed') failure = 'media_signature_invalid';
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') failure = 'media_receive_timeout';
  const diagnostic = { stage, failure };
  if (Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) diagnostic.httpStatus = httpStatus;
  if (observation) Object.assign(diagnostic, playbackObservation(observation));
  return { ok: false, reason: stage === 'media_metadata' ? 'video_metadata_invalid' : 'download_failed', diagnostic };
}
function playbackObservation(value) {
  const result = {};
  for (const key of ['videoPresent', 'playbackStarted', 'frameDecoded']) if (typeof value?.[key] === 'boolean') result[key] = value[key];
  for (const key of ['mediaErrorCode', 'readyState']) if (Number.isInteger(value?.[key]) && value[key] >= 0 && value[key] <= 4) result[key] = value[key];
  if (Number.isInteger(value?.networkState) && value.networkState >= 0 && value.networkState <= 3) result.networkState = value.networkState;
  return result;
}
function receiverDiagnostic(value) {
  const stages = new Set(['media_identity', 'media_fetch', 'media_validate', 'media_save', 'media_metadata', 'receiver_bridge']);
  const failures = new Set(['identity_missing', 'media_origin_rejected', 'media_download_failed', 'media_too_large', 'media_redirect_limit', 'media_content_conflict', 'media_signature_invalid', 'media_storage_failed', 'media_receive_failed', 'media_receive_timeout', 'metadata_unavailable', 'receiver_unavailable']);
  if (!value || !stages.has(value.stage) || !failures.has(value.failure)) return undefined;
  const result = { stage: value.stage, failure: value.failure };
  if (Number.isInteger(value.httpStatus) && value.httpStatus >= 100 && value.httpStatus <= 599) result.httpStatus = value.httpStatus;
  Object.assign(result, playbackObservation(value));
  return result;
}
function createReceiver({ directory, session, BrowserWindow }) {
  const root = path.resolve(directory);
  const checkIdentity = async input => {
    const job = JSON.parse(await fs.readFile(path.join(root, 'job.json'), 'utf8'));
    const cp = JSON.parse(await fs.readFile(path.join(root, 'checkpoint.json'), 'utf8'));
    return input?.jobId === job.id && input.attempt === job.attempt && cp.schemaVersion === 1 && cp.jobId === job.id && cp.attempt === job.attempt && cp.stage === 'received' && cp.submission === 'accepted' && cp.conversationId && cp.workspaceId && cp.itemId && cp.requestId && cp.taskIds?.canvas_id && cp.taskIds?.canvas_sub_id;
  };
  const identityFailure = () => ({ ok: false, reason: 'checkpoint_invalid', diagnostic: { stage: 'media_identity', failure: 'identity_missing' } });
  async function receiveOriginal(input) {
    let stage = 'media_identity', lastStatus;
    try {
      if (!await checkIdentity(input)) return identityFailure();
      stage = 'media_fetch';
      const protocol = { ...core, validateMediaBytes(bytes) { stage = 'media_validate'; return core.validateMediaBytes(bytes); } };
      const result = await downloadMedia(async (url, options) => {
        const response = await session.fetch(url, options); lastStatus = response.status; return response;
      }, input.mediaUrl, protocol, AbortSignal.timeout(180000));
      stage = 'media_save';
      const name = 'result' + result.extension;
      if (!['result.mp4', 'result.webm'].includes(name)) throw Error('media_origin_rejected');
      await saveMedia(path.join(root, name), result.bytes);
      return { ok: true, value: { file: name, mime: result.mime, bytes: result.bytes.length, sha256: createHash('sha256').update(result.bytes).digest('hex') } };
    } catch (error) {
      if (stage === 'media_identity') return identityFailure();
      return receiveFailure(error, stage, lastStatus);
    }
  }
  async function inspectOriginal(input) {
    let viewer, observation;
    try {
      if (!await checkIdentity(input)) return identityFailure();
      let file;
      for (const name of ['result.mp4', 'result.webm']) {
        try { if ((await fs.stat(path.join(root, name))).isFile()) { file = path.join(root, name); break; } }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      if (!file) throw Error('video_metadata_invalid');
      const bytes = await fs.readFile(file), format = core.validateMediaBytes(bytes);
      const html = '<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; media-src \'self\' file:; style-src \'unsafe-inline\'; script-src \'none\'; connect-src \'none\'; base-uri \'none\'; frame-src \'none\'"><title>Local original video verification</title><style>html,body{margin:0;width:100%;height:100%;background:#101113}body{display:grid;place-items:center}video{max-width:100%;max-height:100%;object-fit:contain}</style></head><body><video id="guest-video" src="./' + path.basename(file) + '" preload="auto" muted playsinline controls></video></body></html>';
      const player = path.join(root, 'player.html'); await fs.writeFile(player, html, { mode: 0o600 });
      viewer = new BrowserWindow({ width: 1200, height: 820, show: false, webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
      viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      await viewer.loadFile(player);
      const value = await viewer.webContents.executeJavaScript(`new Promise((resolve,reject)=>{
        const video=document.getElementById('guest-video');let settled=false,started=false,playbackStarted=false;
        const snapshot=()=>({videoPresent:!!video,mediaErrorCode:video?.error?.code||0,readyState:video?.readyState||0,networkState:video?.networkState||0,playbackStarted,frameDecoded:!!video&&video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0});
        const fail=()=>{if(settled)return;settled=true;clearTimeout(timer);resolve(snapshot());};
        const timer=setTimeout(fail,20000);
        if(!video){fail();return;}
        const finish=()=>{
          if(settled||video.readyState<2||!video.videoWidth||!video.videoHeight)return;
          settled=true;clearTimeout(timer);video.pause();
          resolve({...snapshot(),width:video.videoWidth,height:video.videoHeight,duration:video.duration,currentTime:video.currentTime});
        };
        const decode=()=>{
          if(started||video.readyState<2||!Number.isFinite(video.duration)||video.duration<=0)return;
          started=true;video.muted=true;
          Promise.resolve(video.play()).then(()=>{playbackStarted=true;setTimeout(finish,300);},finish);
        };
        video.addEventListener('loadeddata',decode);video.addEventListener('canplay',decode);video.addEventListener('error',fail,{once:true});decode();
      })`);
      observation = value;
      if (!value?.frameDecoded || !(value.readyState >= 2)) throw Error('video_metadata_invalid');
      const frame = await viewer.webContents.capturePage();
      if (frame.isEmpty()) throw Error('video_metadata_invalid');
      await fs.writeFile(path.join(root, 'frame.png'), frame.toPNG(), { mode: 0o600 });
      return { ok: true, value: { file: path.basename(file), mime: format.mime, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...value, frame: 'frame.png' } };
    } catch (error) { return receiveFailure(error, 'media_metadata', undefined, observation); }
    finally { if (viewer && !viewer.isDestroyed()) viewer.close(); }
  }
  return { receiveOriginal, inspectOriginal };
}
module.exports = { createReceiver, receiveFailure, receiverDiagnostic, playbackObservation };

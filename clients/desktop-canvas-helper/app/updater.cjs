'use strict';
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID, verify } = require('node:crypto');

const UPDATE_ROOT = 'https://aivideo.qiongzt.com/clients/updates/';
const UPDATE_FEED = UPDATE_ROOT + 'latest.json';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_UPDATE_BYTES = 512 * 1024 * 1024;
const terminalBlockers = new Set(['task_active','claim_in_flight','claim_unknown','pairing_in_flight','profile_checking','profile_intent_unknown','pending_task','pending_review','state_unknown','storage_unknown','connection_unknown']);
const texts = {
  update_check_failed: '检查更新失败，请稍后重试。',
  update_manifest_invalid: '更新信息未通过校验，未下载或安装。',
  update_download_failed: '下载更新失败，请重试；当前软件和原任务保持。',
  update_file_invalid: '更新文件未通过校验，请重新检查并下载。',
  update_not_ready: '请先检查更新并下载新版本。',
  update_install_failed: '未能启动安装程序，请重试；软件已暂停领取。',
  task_active: '当前任务尚未结束，请完成或处理后再安装更新。',
  claim_in_flight: '本次领取仍在等待响应，已暂停新的领取。响应结束后请重新核对任务。',
  claim_unknown: '存在未确认的领取记录。请恢复连接并核对原领取结果，再重新核对安装条件。',
  profile_checking: '本机配置正在读取或保存。操作结束后请重新核对任务。',
  profile_intent_unknown: '原配置分配结果尚未确认，已保留本机记录；请先处理原连接。',
  pairing_in_flight: '正在连接画布，请连接操作结束后再安装更新。',
  pending_task: '原任务尚未结束，请先在网页画布处理或结束等待，再安装更新。',
  pending_review: '原任务仍待核对，已保留原会话和记录。请先在网页处理；仅结束等待的未知任务仍不能安装更新。',
  state_unknown: '暂时无法确认任务状态，已暂停领取；确认原任务后再安装更新。',
  storage_unknown: '暂时无法读取本机任务状态，已暂停领取，未启动更新安装。',
  connection_unknown: '暂时无法核对原连接的任务，已暂停领取，未启动更新安装。',
};
const failure = code => Object.assign(new Error(code), { updateCode: code });
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function versionParts(value) {
  if (typeof value !== 'string' || value.length > 35 || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) throw failure('update_manifest_invalid');
  const parts = value.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw failure('update_manifest_invalid');
  return parts;
}
function compareVersion(first, second) {
  const a = versionParts(first), b = versionParts(second);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  return 0;
}
function base64(value) {
  if (typeof value !== 'string' || !value.length || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw failure('update_manifest_invalid');
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value) throw failure('update_manifest_invalid');
  return decoded;
}
function decodeJson(bytes) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw failure('update_manifest_invalid'); }
}
function validPublishedAt(value) {
  const match = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  return new Date(value).toISOString() === match[1] + '.' + (match[2] || '').padEnd(3, '0') + 'Z';
}
function verifyManifest(bytes, publicKey) {
  try {
    if (bytes.length > MAX_MANIFEST_BYTES) throw failure('update_manifest_invalid');
    const envelope = decodeJson(bytes);
    if (!exactKeys(envelope, ['payload', 'signature'])) throw failure('update_manifest_invalid');
    const payload = base64(envelope.payload), signature = base64(envelope.signature);
    if (signature.length !== 64 || !verify(null, payload, publicKey, signature)) throw failure('update_manifest_invalid');
    const manifest = decodeJson(payload);
    if (!exactKeys(manifest, ['schemaVersion', 'version', 'platform', 'url', 'bytes', 'sha256', 'publishedAt'])) throw failure('update_manifest_invalid');
    versionParts(manifest.version);
    if (manifest.schemaVersion !== 1 || manifest.platform !== 'win32-x64' || manifest.url !== UPDATE_ROOT + 'MojianCanvasHelper-Setup-' + manifest.version + '.exe' || !Number.isSafeInteger(manifest.bytes) || manifest.bytes < 1 || manifest.bytes > MAX_UPDATE_BYTES || typeof manifest.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.sha256) || !validPublishedAt(manifest.publishedAt)) throw failure('update_manifest_invalid');
    return Object.freeze(manifest);
  } catch { throw failure('update_manifest_invalid'); }
}
function contentLength(response, limit) {
  const value = response.headers?.get('content-length');
  if (value == null) return null;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > limit) throw failure('update_file_invalid');
  return Number(value);
}
async function responseBody(response, url, limit, expectedLength = null) {
  try {
    if (response.status !== 200 || response.redirected || response.url && response.url !== url || !response.body) throw failure('update_file_invalid');
    const length = contentLength(response, limit);
    if (expectedLength !== null && length !== null && length !== expectedLength) throw failure('update_file_invalid');
    return response.body;
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    throw error;
  }
}
async function verifyFile(file, manifest) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size !== manifest.bytes) return false;
    const hash = createHash('sha256');
    let size = 0;
    for await (const bytes of createReadStream(file)) {
      size += bytes.length;
      if (size > manifest.bytes) return false;
      hash.update(bytes);
    }
    return size === manifest.bytes && hash.digest('hex') === manifest.sha256;
  } catch { return false; }
}

function createUpdater(options) {
  const { currentVersion, publicKey, getInstallBlocker, onState, launchInstaller } = options;
  const fetch = options.fetch;
  versionParts(currentVersion);
  if (typeof fetch !== 'function' || typeof getInstallBlocker !== 'function' || typeof launchInstaller !== 'function' || typeof options.cacheDirectory !== 'string' || !path.isAbsolute(options.cacheDirectory)) throw Error('invalid_update_options');
  const directory = path.resolve(options.cacheDirectory), installer = path.join(directory, 'MojianCanvasHelper-Setup.exe');
  let latest = null, busy = false;
  const clearBlockers = {blocked:false,blockers:[],blockerCount:0};
  let state = { phase:'idle',version:currentVersion,latestVersion:'',progress:0,message:'点击检查更新，软件仅在你确认后下载和安装。',errorCode:'',...clearBlockers };
  const snapshot = () => ({ ...state,blockers:state.blockers.map(value=>({...value})) });
  function publish(value) {
    state = { ...state, ...value };
    try { onState?.(snapshot()); } catch {}
    return snapshot();
  }
  async function perform(run, fallback) {
    if (busy || state.phase === 'installing') return snapshot();
    busy = true;
    try { return await run(); }
    catch (error) {
      const code = Object.hasOwn(texts, error?.updateCode) ? error.updateCode : fallback;
      return publish({ phase: 'error', message: texts[code], errorCode: code });
    } finally { busy = false; }
  }
  const request = (url, milliseconds, accept) => fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', headers: { Accept: accept, 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(milliseconds) });
  const inspectTasks = async () => {
    let reason;
    try{reason=await getInstallBlocker({allowPreservation:typeof options.preserveTasks==='function'});}catch{reason='state_unknown';}
    if(reason==null)return null;
    if(typeof options.preserveTasks==='function' && reason.code==='preserved_tasks' && /^[a-f0-9]{64}$/.test(reason.preservation?.signature||''))return {preservation:{signature:reason.preservation.signature}};
    const input=typeof reason==='object'?reason:{code:reason};
    const code=terminalBlockers.has(input.code)?input.code:'state_unknown';
    const clean=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,160):'';
    const blockers=Array.isArray(input.blockers)?input.blockers.slice(0,100).map(row=>({
      code:terminalBlockers.has(row?.code)?row.code:'state_unknown',
      ...(['electron','chrome'].includes(row?.runtime)?{runtime:row.runtime}:{}),connectionName:clean(row?.connectionName),title:clean(row?.title),
      ...(/^[A-Za-z0-9_-]{1,128}$/.test(row?.jobId||'')&&Number.isSafeInteger(row?.attempt)&&row.attempt>0?{jobId:row.jobId,attempt:row.attempt}:{})
    })):[];
    const blockerCount=Number.isSafeInteger(input.blockerCount)&&input.blockerCount>=blockers.length?input.blockerCount:blockers.length;
    return {code,blockers,blockerCount};
  };
  const showBlockers = result => publish({phase:'ready',blocked:true,errorCode:result.code,message:texts[result.code],blockers:result.blockers,blockerCount:result.blockerCount});
  return Object.freeze({
    get state() { return snapshot(); },
    check: () => perform(async () => {
      latest = null;
      publish({ phase: 'checking', latestVersion: '', progress: 0, message: '正在检查更新…', errorCode: '',...clearBlockers });
      const response = await request(UPDATE_FEED, 20000, 'application/json');
      let body;
      try { body = await responseBody(response, UPDATE_FEED, MAX_MANIFEST_BYTES); }
      catch { throw failure('update_manifest_invalid'); }
      const parts = []; let length = 0;
      for await (const part of body) {
        const bytes = Buffer.from(part);
        length += bytes.length;
        if (length > MAX_MANIFEST_BYTES) throw failure('update_manifest_invalid');
        parts.push(Buffer.from(bytes));
      }
      const manifest = verifyManifest(Buffer.concat(parts), publicKey);
      if (compareVersion(manifest.version, currentVersion) <= 0) return publish({ phase: 'current', latestVersion: manifest.version, message: '当前已是最新版本。', errorCode: '' });
      latest = manifest;
      return publish({ phase: 'available', latestVersion: latest.version, message: '发现新版本 ' + latest.version + '，可下载更新。', errorCode: '' });
    }, 'update_check_failed'),
    download: () => perform(async () => {
      if (!latest || compareVersion(latest.version, currentVersion) <= 0) throw failure('update_not_ready');
      publish({ phase: 'downloading', progress: 0, message: '正在下载并校验更新…', errorCode: '',...clearBlockers });
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      if (await verifyFile(installer, latest)) return publish({ phase: 'ready', progress: 100, message: '更新已校验，点击安装更新；安装前会核对原任务。', errorCode: '' });
      const temporary = path.join(directory, 'installer-' + randomUUID() + '.tmp');
      let file;
      try {
        const response = await request(latest.url, 600000, 'application/octet-stream');
        const body = await responseBody(response, latest.url, latest.bytes, latest.bytes);
        file = await fs.open(temporary, 'wx', 0o600);
        const hash = createHash('sha256'); let length = 0, progress = 0;
        for await (const part of body) {
          const bytes = Buffer.from(part);
          length += bytes.length;
          if (length > latest.bytes) throw failure('update_file_invalid');
          hash.update(bytes); await file.writeFile(bytes);
          const next = Math.min(99, Math.floor(length / latest.bytes * 100));
          if (next !== progress) { progress = next; publish({ progress }); }
        }
        if (length !== latest.bytes || hash.digest('hex') !== latest.sha256) throw failure('update_file_invalid');
        await file.sync(); await file.close(); file = null;
        await fs.rename(temporary, installer);
        return publish({ phase: 'ready', progress: 100, message: '更新已校验，点击安装更新；安装前会核对原任务。', errorCode: '' });
      } finally {
        if (file) await file.close().catch(() => {});
        await fs.rm(temporary, { force: true }).catch(() => {});
      }
    }, 'update_download_failed'),
    install: () => perform(async () => {
      if (!latest || state.phase !== 'ready') throw failure('update_not_ready');
      publish({ phase: 'installing', message: '正在核对原任务与更新文件…', errorCode: '',...clearBlockers });
      if (!await verifyFile(installer, latest)) throw failure('update_file_invalid');
      const blocked=await inspectTasks();if(blocked && !blocked.preservation)return showBlockers(blocked);
      if(blocked?.preservation){
        publish({message:'正在保留原任务、检查点与已缓存结果；不会清理会话或重新提交…'});
        let saved;
        try{saved=await options.preserveTasks();if(typeof saved?.verify!=='function')throw Error('invalid_preservation');}
        catch{throw failure('storage_unknown');}
        const again=await inspectTasks();
        if(!again?.preservation || again.preservation.signature!==blocked.preservation.signature)return showBlockers(again?.code?again:{code:'storage_unknown',blockers:[],blockerCount:0});
        try{await saved.verify();}catch{throw failure('storage_unknown');}
        if(!await verifyFile(installer,latest))throw failure('update_file_invalid');
      }
      await launchInstaller(installer, latest.version);
      return publish({ phase: 'installing', message: '已启动安装程序，当前软件即将退出。', errorCode: '' });
    }, 'update_install_failed'),
    recheck:()=>perform(async()=>{
      if(!latest||state.phase!=='ready')throw failure('update_not_ready');
      publish({phase:'inspecting',message:'正在只读核对原任务，不会领取或生成新任务…',errorCode:''});
      const blocked=await inspectTasks();if(blocked && !blocked.preservation)return showBlockers(blocked);
      return publish({phase:'ready',message:blocked?.preservation?'可以安装更新。已停止的上传任务与旧连接将先备份并原位保留，不会清理或自动继续。':'原任务已核对，可以点击安装更新并重启。',errorCode:'',...clearBlockers});
    },'update_install_failed'),
  });
}
module.exports = { createUpdater, verifyManifest, compareVersion, UPDATE_FEED, MAX_UPDATE_BYTES };

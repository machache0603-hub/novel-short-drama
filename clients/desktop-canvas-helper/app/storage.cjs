'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const protocol = require('./shared.cjs')('core.js');
const references = require('./shared.cjs')('references.js');

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}

async function readJson(file, fallback = null) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw Error('local_storage_unavailable'); }
}

function validateBaseUrl(value) {
  let url; try { url = new URL(value); } catch { throw Error('invalid_service_url'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) throw Error('invalid_service_url');
  return url.origin;
}

function taskFile(root, job, suffix = '.json') {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(job.id) || !Number.isSafeInteger(job.attempt) || job.attempt < 1) throw Error('invalid_task_identity');
  return path.join(root, job.id + '-' + job.attempt + suffix);
}
async function ensureReplaceable(connection, getJob) {
  if (connection?.scheduler?.claim) throw Error('claim_requires_attention');
  for (const pending of pendingJobs(connection)) {
    const job = await getJob(pending.id, pending.attempt);
    if (!job || job.id !== pending.id || job.attempt !== pending.attempt || job.reclaimable === false || !['done', 'failed', 'stopped'].includes(job.phase)) throw Error('pending_task_requires_attention');
  }
}
function pendingJobs(connection) {
  const jobs = Object.values(connection?.scheduler?.pending || {});
  if (connection?.pendingJob && !jobs.some(job => job.id === connection.pendingJob.id && job.attempt === connection.pendingJob.attempt)) jobs.push(connection.pendingJob);
  if (jobs.some(job => !job || !/^[A-Za-z0-9_-]{1,128}$/.test(job.id || '') || !Number.isSafeInteger(job.attempt) || job.attempt < 1)) throw Error('local_storage_unavailable');
  return jobs.sort((a,b) => (a.id+':'+a.attempt).localeCompare(b.id+':'+b.attempt));
}
function sameAcceptedReceipt(job, local, remote) {
  if (local?.schemaVersion !== 1 || local.jobId !== job.id || local.attempt !== job.attempt || local.submission !== 'accepted' || local.stage !== 'received' || remote?.submission !== 'accepted') return false;
  return ['workspaceId','itemId','requestId'].every(key => typeof local[key] === 'string' && local[key] && local[key] === remote[key]) && ['canvas_id','canvas_sub_id'].every(key => typeof local.taskIds?.[key] === 'string' && local.taskIds[key] && local.taskIds[key] === remote.taskIds?.[key]);
}

class Store {
  constructor(root, safeStorage) { this.root = root; this.safeStorage = safeStorage; }
  async config() {
    const saved = await readJson(path.join(this.root, 'connection.json'), {});
    let token = '';
    if (saved.encryptedToken && this.safeStorage.isEncryptionAvailable()) token = this.safeStorage.decryptString(Buffer.from(saved.encryptedToken, 'base64'));
    else if (saved.token) token = saved.token;
    return { ...saved, token };
  }
  async saveConfig(value) {
    const saved = { ...value }; delete saved.token;
    if (value.token && this.safeStorage.isEncryptionAvailable()) saved.encryptedToken = this.safeStorage.encryptString(value.token).toString('base64');
    else if (value.token) saved.token = value.token;
    await writeJson(path.join(this.root, 'connection.json'), saved);
  }
  checkpoint(job) { return readJson(taskFile(path.join(this.root, 'jobs'), job)); }
  saveCheckpoint(job, checkpoint) { return writeJson(taskFile(path.join(this.root, 'jobs'), job), checkpoint); }
  saveFailure(job, value) { return writeJson(taskFile(path.join(this.root, 'diagnostics'), job), protocol.safeFailure(job, value)); }
  async recordUploadDiagnostic(job, diagnostic) {
    const file=taskFile(path.join(this.root,'upload-diagnostics'),job),old=await readJson(file),next=protocol.safeDiagnostic(diagnostic);
    if(next?.stage!=='reference_upload')throw Error('local_storage_unavailable');
    if(old&&(old.schemaVersion!==1||old.jobId!==job.id||old.attempt!==job.attempt||old.sessionId!==(job.sessionId||'')||!references.sameUploadDiagnostic(protocol.safeDiagnostic(old.diagnostic),old.diagnostic)))throw Error('local_storage_unavailable');
    const value=protocol.safeDiagnostic(references.mergeUploadDiagnostic(old?.diagnostic,next));
    await writeJson(file,{schemaVersion:1,jobId:job.id,attempt:job.attempt,sessionId:job.sessionId||'',diagnostic:value});
    return value;
  }
  referenceFile(job, reference) {
    if (!Number.isInteger(reference?.referenceIndex) || reference.referenceIndex < 0 || reference.referenceIndex > 10) throw Error('invalid_reference_identity');
    return taskFile(path.join(this.root,'reference-receipts'),job,'-'+reference.referenceIndex+'.json');
  }
  async referenceReceipt(job, checkpoint, reference) {
    const value = await readJson(this.referenceFile(job,reference));
    try { return references.cachedReceipt(value,job,checkpoint,reference); } catch { throw Error('local_storage_unavailable'); }
  }
  async saveReferenceReceipt(job, checkpoint, reference, receipt) {
    const file=this.referenceFile(job,reference),next=references.receiptRecord(job,checkpoint,reference,receipt),old=await readJson(file);
    if(old){
      if(JSON.stringify(references.cachedReceipt(old,job,checkpoint,reference))!==JSON.stringify(next.receipt))throw Error('local_storage_unavailable');
      return;
    }
    return writeJson(file,next);
  }
  mediaFile(job, extension) {
    const format = extension.replace(/^\./, '');
    if (!['mp4', 'webm'].includes(format)) throw Error('invalid_media_format');
    return taskFile(path.join(this.root, 'media'), job, '.' + format);
  }
  async clearMedia(job) {
    for (const extension of ['mp4','webm']) await fs.rm(this.mediaFile(job, extension), { force:true });
    for (let referenceIndex=0;referenceIndex<11;referenceIndex++) await fs.rm(this.referenceFile(job,{referenceIndex}),{force:true});
  }
}

module.exports = { writeJson, readJson, validateBaseUrl, taskFile, pendingJobs, ensureReplaceable, sameAcceptedReceipt, Store };

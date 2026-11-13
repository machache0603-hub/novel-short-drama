'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, randomBytes } = require('node:crypto');
const { readJson, writeJson } = require('./storage.cjs');

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(value);
const taskKey = job => {
  if (!job || !/^[A-Za-z0-9_-]{1,128}$/.test(job.id || '') || !Number.isSafeInteger(job.attempt) || job.attempt < 1) throw Error('invalid_task_identity');
  return job.id + ':' + job.attempt;
};

// 本地配置身份与浏览器数据分开保存。清理不修改 UUID、种子或提交记录。
class LocalProfiles {
  constructor(root, { randomId = randomUUID, randomSeed = () => randomBytes(16).toString('hex') } = {}) {
    this.root = path.resolve(root);
    this.randomId = randomId;
    this.randomSeed = randomSeed;
    this.queue = Promise.resolve();
  }
  file(id) {
    if (!validId(id)) throw Error('invalid_profile_identity');
    return path.join(this.root, 'records', id + '.json');
  }
  partition(id) { this.file(id); return 'persist:canvas-profile-' + id; }
  browserDirectory(id) {
    this.file(id);
    return path.join(this.root, 'browsers', id);
  }
  async load(id) {
    const value = await readJson(this.file(id));
    if (!value || value.schemaVersion !== 1 || value.id !== id || !/^[a-f0-9]{32}$/.test(value.fingerprintSeed || '') || !['electron','chrome'].includes(value.runtime) || !value.jobs || typeof value.jobs !== 'object' || Array.isArray(value.jobs) || !value.submissions || typeof value.submissions !== 'object' || Array.isArray(value.submissions)) throw Error('local_storage_unavailable');
    return value;
  }
  async list() {
    let names;
    try { names = await fs.readdir(path.join(this.root, 'records')); }
    catch (error) { if (error.code === 'ENOENT') return []; throw Error('local_storage_unavailable'); }
    return Promise.all(names.filter(name => name.endsWith('.json')).map(name => this.load(name.slice(0,-5))));
  }
  change(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }
  create(runtime, id = this.randomId()) {
    return this.change(async () => {
      if (!['electron','chrome'].includes(runtime) || !validId(id)) throw Error('invalid_profile_identity');
      const existing = await readJson(this.file(id));
      if (existing) {
        const saved = await this.load(id);
        if (saved.runtime !== runtime || saved.cleared) throw Error('profile_identity_conflict');
        return saved;
      }
      const value = { schemaVersion:1,id,runtime,fingerprintSeed:this.randomSeed(),createdAt:Date.now(),jobs:{},submissions:{},retired:false,cleared:false };
      await writeJson(this.file(id),value);
      return value;
    });
  }
  bind(id, job) {
    return this.change(async () => {
      const value = await this.load(id), key = taskKey(job);
      if (job.sessionId !== id || value.cleared || value.cleaning || !value.jobs[key] && value.retired) throw Error('profile_identity_conflict');
      value.jobs[key] = { id:job.id,attempt:job.attempt,sessionId:id };
      await writeJson(this.file(id),value);
      return value;
    });
  }
  submitted(id, job) {
    return this.change(async () => {
      const value = await this.load(id), key = taskKey(job);
      if (!value.jobs[key] || job.sessionId !== id || value.cleared || value.cleaning) throw Error('profile_identity_conflict');
      if (!value.submissions[key]) {
        if (Object.keys(value.submissions).length >= 2) throw Error('profile_retired');
        value.submissions[key] = true;
      }
      value.retired ||= Object.keys(value.submissions).length >= 2;
      await writeJson(this.file(id),value);
      return value;
    });
  }
  // 服务端先授予清理许可；再次逐任务读取，未知或仅结束等待不能清理。
  clear(id, { permit, getJob, hasActive, closePages, clearBrowserData, acknowledge }) {
    return this.change(async () => {
      const value = await this.load(id);
      if (value.cleared) return value;
      if (hasActive(id)) throw Error('profile_active');
      const permission = await permit(id);
      if (permission?.allowed !== true || permission.sessionId !== id) throw Error('profile_not_reclaimable');
      for (const original of Object.values(value.jobs)) {
        const latest = await getJob(original);
        if (!latest || latest.id !== original.id || latest.attempt !== original.attempt || latest.sessionId !== id || latest.reclaimable !== true) throw Error('profile_not_reclaimable');
      }
      if (hasActive(id)) throw Error('profile_active');
      value.retired = true;
      value.cleaning = true;
      await writeJson(this.file(id),value);
      await closePages(id);
      if (hasActive(id)) throw Error('profile_active');
      await clearBrowserData(value);
      const acknowledgement=await acknowledge(id);
      if(acknowledgement?.sessionId!==id||acknowledgement.allowed!==true||acknowledgement.closed!==true)throw Error('profile_cleanup_unconfirmed');
      value.cleaning = false;
      value.cleared = true;
      value.clearedAt = Date.now();
      await writeJson(this.file(id),value);
      return value;
    });
  }
}

module.exports = { LocalProfiles, validId, taskKey };

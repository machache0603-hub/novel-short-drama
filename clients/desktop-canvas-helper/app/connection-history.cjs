'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Store, readJson, writeJson, validateBaseUrl, pendingJobs } = require('./storage.cjs');

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const signature = value => JSON.stringify({ baseUrl:value.baseUrl, token:value.token, deviceId:value.deviceId, name:value.name, scheduler:value.scheduler, pendingJob:value.pendingJob });

// Retain the original encrypted connection before a manual replacement. Its
// task stores, browser partitions and profile directories stay in place.
class ConnectionHistory {
  constructor(root, safeStorage) { this.root = root; this.safeStorage = safeStorage; }
  async entries() {
    let names;
    try { names = await fs.readdir(this.root); }
    catch (error) { if (error.code === 'ENOENT') return []; throw Error('local_storage_unavailable'); }
    if (names.some(name => !/^[a-f0-9-]{36}$/.test(name))) throw Error('local_storage_unavailable');
    return names.sort().map(name => new Store(path.join(this.root,name),this.safeStorage));
  }
  async preserve(original, expected) {
    if (!expected.token) {
      if (expected.deviceId || expected.encryptedToken || expected.pendingJob || pendingJobs(expected).length || expected.scheduler?.claim) throw Error('local_storage_unavailable');
      return false;
    }
    if (!validId(expected.deviceId)) throw Error('local_storage_unavailable');
    validateBaseUrl(expected.baseUrl);
    const current = await original.config();
    if (signature(current)!==signature(expected)) throw Error('pairing_state_changed');
    const raw = await readJson(path.join(original.root,'connection.json'));
    if (!raw || raw.token && raw.token!==expected.token) throw Error('local_storage_unavailable');
    const archived = new Store(path.join(this.root,randomUUID()),this.safeStorage);
    await writeJson(path.join(archived.root,'connection.json'),raw);
    if (signature(await archived.config())!==signature(expected) || signature(await original.config())!==signature(expected)) throw Error('pairing_state_changed');
    return true;
  }
  async sources({ client, poolSources }) {
    const sources = [], issues = [];
    let entries;
    try { entries = await this.entries(); } catch { return {sources,issues:[{code:'storage_unknown',runtime:'electron'}]}; }
    for (const store of entries) {
      let config;
      try {
        config = await store.config();
        if (!config.token || !validId(config.deviceId)) throw Error('local_storage_unavailable');
        validateBaseUrl(config.baseUrl);
      } catch { issues.push({code:'storage_unknown',runtime:'electron'});continue; }
      sources.push({runtime:'electron',retained:true,connectionName:config.name,read:()=>store.config(),current:()=>store.config(),getJob:(id,attempt)=>client(config).getJob(id,attempt)});
      try { const catalog = await poolSources(config);sources.push(...catalog.sources);issues.push(...catalog.issues); }
      catch { issues.push({code:'storage_unknown',runtime:'electron',connectionName:config.name}); }
    }
    return {sources,issues};
  }
}
module.exports = { ConnectionHistory };

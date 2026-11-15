'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { Store, readJson, writeJson, validateBaseUrl, pendingJobs } = require('./storage.cjs');

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const signature = value => JSON.stringify({ baseUrl:value.baseUrl, token:value.token, deviceId:value.deviceId, name:value.name, scheduler:value.scheduler, pendingJob:value.pendingJob });

// Retain the original encrypted connection before a manual replacement. Its
// task stores, browser partitions and profile directories stay in place.
class ConnectionHistory {
  constructor(root, safeStorage) { this.root = path.resolve(root); this.archiveRoot=path.join(path.dirname(this.root),'recovery-connections-v1');this.safeStorage = safeStorage;this.sweeping=false; }
  async recoveryEntries() { return this.entries(this.archiveRoot); }
  async entries(root=this.root) {
    let names;
    try { const stat=await fs.lstat(root);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('local_storage_unavailable');names = await fs.readdir(root); }
    catch (error) { if (error.code === 'ENOENT') return []; throw Error('local_storage_unavailable'); }
    if (names.some(name => !/^[a-f0-9-]{36}$/.test(name))) throw Error('local_storage_unavailable');
    for(const name of names){const entry=await fs.lstat(path.join(root,name));if(!entry.isDirectory()||entry.isSymbolicLink())throw Error('local_storage_unavailable');}
    return names.sort().map(name => new Store(path.join(root,name),this.safeStorage));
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
  // The original profile and job directories never move. Only dormant logical
  // connection records leave the active history after a verified atomic move.
  async sweep({ inspect, quiet=()=>false, localSafe=async()=>false, stopped=new Map(), preserveUnknown=false, now=Date.now }) {
    if(this.sweeping)return;this.sweeping=true;
    try {
      for(const store of await this.entries()){
        const config=await store.config();if(!validId(config.deviceId)||!quiet(config.deviceId))continue;
        let status;
        try{status=stopped.get(validateBaseUrl(config.baseUrl)+':'+config.deviceId)||await inspect(config);}
        catch(error){if(error?.code!=='connection_expired'||!await localSafe(config))continue;status={state:'expired',canForget:true};}
        const confirmed=['paused','revoked'].includes(status?.state)&&status.canForget===true;
        if(!confirmed&&!(preserveUnknown&&['paused','revoked','expired'].includes(status?.state)))continue;
        if(!quiet(config.deviceId))continue;
        const name=path.basename(store.root),source=path.resolve(store.root),destination=path.join(this.archiveRoot,name);
        if(path.dirname(source)!==this.root||!/^[-a-f0-9]{36}$/.test(name))throw Error('local_storage_unavailable');
        const sourceStat=await fs.lstat(source);if(!sourceStat.isDirectory()||sourceStat.isSymbolicLink())throw Error('local_storage_unavailable');
        const files=await fs.readdir(source);if(files.some(n=>n!=='connection.json'))continue;
        const file=path.join(source,'connection.json'),stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('local_storage_unavailable');
        const bytes=await fs.readFile(file),sha256=createHash('sha256').update(bytes).digest('hex');
        await fs.mkdir(this.archiveRoot,{recursive:true,mode:0o700});if((await fs.lstat(this.archiveRoot)).isSymbolicLink())throw Error('local_storage_unavailable');
        try{await fs.lstat(destination);throw Error('local_storage_unavailable');}catch(error){if(error.code!=='ENOENT')throw error;}
        if(!quiet(config.deviceId))continue;
        await fs.rename(source,destination);
        if(!bytes.equals(await fs.readFile(path.join(destination,'connection.json'))))throw Error('local_storage_unavailable');
        await writeJson(path.join(destination,'archive.json'),{schemaVersion:1,deviceId:config.deviceId,archivedAt:now(),canForget:(confirmed||status.state==='expired')&&await localSafe(config),bytes:bytes.length,sha256});
      }
      // Only fully settled archives expire. Unknown records remain recoverable.
      for(const store of await this.recoveryEntries()){
        const meta=await readJson(path.join(store.root,'archive.json'));
        if(meta?.schemaVersion!==1||meta.canForget!==true||!Number.isSafeInteger(meta.archivedAt)||now()-meta.archivedAt<7*86400000||!validId(meta.deviceId)||!quiet(meta.deviceId))continue;
        const folder=path.resolve(store.root);if(path.dirname(folder)!==this.archiveRoot)throw Error('local_storage_unavailable');
        const folderStat=await fs.lstat(folder);if(!folderStat.isDirectory()||folderStat.isSymbolicLink()||path.dirname(await fs.realpath(folder))!==await fs.realpath(this.archiveRoot))throw Error('local_storage_unavailable');
        const entries=await fs.readdir(folder);if(entries.some(n=>!['connection.json','archive.json'].includes(n)))continue;
        if(!entries.includes('connection.json'))continue;
        const connectionStat=await fs.lstat(path.join(folder,'connection.json'));if(!connectionStat.isFile()||connectionStat.isSymbolicLink())throw Error('local_storage_unavailable');
        const config=await store.config();if(config.deviceId!==meta.deviceId||!await localSafe(config))continue;
        let current;try{current=await inspect(config);}catch{continue;}
        if(!['paused','revoked'].includes(current?.state)||current.canForget!==true||!quiet(meta.deviceId))continue;
        const bytes=await fs.readFile(path.join(folder,'connection.json'));
        if(bytes.length!==meta.bytes||createHash('sha256').update(bytes).digest('hex')!==meta.sha256)throw Error('local_storage_unavailable');
        // Fixed owned directory, regular checked members only; no browser data.
        for(const name of entries){const file=path.join(folder,name);if(!(await fs.lstat(file)).isFile()||(await fs.lstat(file)).isSymbolicLink())throw Error('local_storage_unavailable');}
        await fs.unlink(path.join(folder,'connection.json'));await fs.unlink(path.join(folder,'archive.json'));await fs.rmdir(folder);
      }
    } finally {this.sweeping=false;}
  }
  async sources({ client, poolSources, quiet=()=>false }) {
    const sources = [], issues = [];
    let entries;
    try { entries = [...await this.entries(),...await this.recoveryEntries()]; } catch { return {sources,issues:[{code:'storage_unknown',runtime:'electron'}]}; }
    for (const store of entries) {
      let config;
      try {
        config = await store.config();
        if (!config.token || !validId(config.deviceId)) throw Error('local_storage_unavailable');
        validateBaseUrl(config.baseUrl);
      } catch { issues.push({code:'storage_unknown',runtime:'electron'});continue; }
      const quiescent=quiet(config.deviceId);
      sources.push({runtime:'electron',retained:true,quiescent,connectionName:config.name,read:()=>store.config(),current:()=>store.config(),getJob:(id,attempt)=>client(config).getJob(id,attempt)});
      try { const catalog = await poolSources(config);sources.push(...catalog.sources.map(s=>({...s,quiescent})));issues.push(...catalog.issues.map(i=>({...i,preservationSafe:quiescent}))); }
      catch { issues.push({code:'storage_unknown',runtime:'electron',connectionName:config.name}); }
    }
    return {sources,issues};
  }
}
module.exports = { ConnectionHistory };

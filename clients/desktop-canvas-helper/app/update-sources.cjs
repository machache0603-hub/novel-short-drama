'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { Store, readJson } = require('./storage.cjs');
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

// Inspect durable registrations without initializing workers or opening pages.
async function readPoolUpdateSources(pool, { retained = false } = {}) {
  const sources = [], issues = [], label = { runtime:pool.connection.runtime,connectionName:pool.connection.name || '' };
  const issue = code => issues.push({code,...label});
  let remote, saved;
  if (!retained) {
    try { remote = await pool.client(pool.connection).profiles(); }
    catch { issue('state_unknown'); return {sources,issues}; }
  }
  try { saved = await readJson(path.join(pool.root,'pool.json')); }
  catch { issue('storage_unknown'); return {sources,issues}; }
  const sessions=retained ? [] : remote?.sessions??[];
  if (!retained && (!remote || !Array.isArray(sessions) || !Number.isSafeInteger(remote.sequence) || remote.sequence < 0 || sessions.some(p=>!validId(p?.id)))) {
    issue('state_unknown'); return {sources,issues};
  }
  if (!saved) {
    if (sessions.some(p=>!p.closed) || pool.workers.size) issue('storage_unknown');
    if (retained) {
      for (const directory of ['executors',path.join('profiles','records')]) {
        try { if ((await fs.readdir(path.join(pool.root,directory))).length) issue('storage_unknown'); }
        catch (error) { if (error.code!=='ENOENT') issue('storage_unknown'); }
      }
    }
    return {sources,issues};
  }
  if (saved.schemaVersion!==1 || saved.deviceId!==pool.connection.deviceId || !saved.sessions || typeof saved.sessions!=='object' || Array.isArray(saved.sessions) || !Number.isSafeInteger(saved.sequence)) {
    issue('storage_unknown'); return {sources,issues};
  }
  if (saved.intent) issue('profile_intent_unknown');
  const ids = new Set([...Object.keys(saved.sessions),...pool.workers.keys(),...sessions.filter(p=>!p.closed).map(p=>p.id)]);
  if (retained) {
    try { for (const name of await fs.readdir(path.join(pool.root,'profiles','records'))) {
      if (!name.endsWith('.json')) { issue('storage_unknown'); continue; }
      ids.add(name.slice(0,-5));
    } } catch (error) { if (error.code!=='ENOENT') issue('storage_unknown'); }
  }
  try { for (const dir of await fs.readdir(path.join(pool.root,'executors'),{withFileTypes:true})) if (dir.isDirectory()) ids.add(dir.name); }
  catch (error) { if (error.code!=='ENOENT') issue('storage_unknown'); }
  for (const id of ids) {
    if (!validId(id)) { issue('storage_unknown'); continue; }
    const store = pool.workers.get(id)?.store || new Store(path.join(pool.root,'executors',id),pool.safeStorage);
    let config,profile;
    try { config = await store.config(); profile=await pool.profiles.load(id); } catch { issue('storage_unknown'); continue; }
    if(profile.runtime!==pool.connection.runtime){issue('connection_unknown');continue;}
    if(profile.cleared&&sessions.some(p=>p.id===id&&p.closed)&&!Object.keys(config.scheduler?.pending||{}).length&&!config.scheduler?.claim&&!config.pendingJob)continue;
    if (config.deviceId!==pool.connection.deviceId || config.baseUrl!==pool.connection.baseUrl || config.token!==pool.connection.token || config.scheduler?.sessionId!==id) {
      issue('connection_unknown'); continue;
    }
    const merge=async value=>{
      const record=await pool.profiles.load(id),out=structuredClone(value);
      if(record.runtime!==pool.connection.runtime)throw Error('connection_unknown');
      for(const[key,job]of [...Object.entries(record.jobs),...Object.entries(out.scheduler.pending)])if(!job||!validId(job.id)||!Number.isSafeInteger(job.attempt)||job.attempt<1||key!==job.id+':'+job.attempt||job.sessionId!==id)throw Error('storage_unknown');
      out.scheduler={...out.scheduler,pending:{...record.jobs,...out.scheduler.pending}};
      return out;
    };
    sources.push({...label,retained,sessionId:id,read:async()=>merge(await store.config()),current:()=>merge(pool.workers.get(id)?.config||config),readCheckpoint:job=>store.checkpoint(job),getJob:(jobId,attempt)=>pool.client(config).getJob(jobId,attempt)});
  }
  return {sources,issues};
}
module.exports = { readPoolUpdateSources };

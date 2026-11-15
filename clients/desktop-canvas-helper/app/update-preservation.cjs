'use strict';
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { writeJson } = require('./storage.cjs');

const unavailable = () => Error('update_preservation_failed');
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Copy only executor records and cached results. Browser directories stay in
// place; installing never grants permission to clear or retire their sessions.
async function inventory(root) {
  const rows = [];
  async function walk(file) {
    let stat;
    try { stat = await fs.lstat(file); } catch (error) { if (error.code==='ENOENT') return; throw unavailable(); }
    if (stat.isSymbolicLink()) throw unavailable();
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort()) await walk(path.join(file,name));
    } else if (stat.isFile()) {
      const relative=path.relative(root,file);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw unavailable();
      rows.push({path:relative,bytes:stat.size,sha256:await digest(file)});
    } else throw unavailable();
  }
  async function pools(directory) {
    let entries;
    try { const stat=await fs.lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink())throw unavailable();entries=await fs.readdir(directory,{withFileTypes:true}); }
    catch (error) { if(error.code==='ENOENT')return;throw unavailable(); }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !/^[A-Za-z0-9_-]{1,128}$/.test(entry.name)) throw unavailable();
      const base=path.join(directory,entry.name);
      for (const part of ['pool.json','executors',path.join('profiles','records')]) await walk(path.join(base,part));
    }
  }
  await walk(path.join(root,'executor-v1'));
  await walk(path.join(root,'retained-connections-v1'));
  await walk(path.join(root,'recovery-connections-v1'));
  await pools(path.join(root,'profile-pools'));
  await walk(path.join(root,'chrome-broker-v1','identity'));
  await walk(path.join(root,'chrome-broker-v1','connections'));
  await pools(path.join(root,'chrome-broker-v1','pools'));
  return rows.sort((a,b)=>a.path.localeCompare(b.path));
}

async function preserveForUpdate(root) {
  root=path.resolve(root);
  if ((await fs.lstat(root)).isSymbolicLink()) throw unavailable();
  const before=await inventory(root);
  const destination=path.join(root,'update-preserved-v1',randomUUID());
  await fs.mkdir(destination,{recursive:true,mode:0o700});
  for (const row of before) {
    const original=path.join(root,row.path),copy=path.join(destination,'files',row.path);
    await fs.mkdir(path.dirname(copy),{recursive:true,mode:0o700});
    await fs.copyFile(original,copy,require('node:fs').constants.COPYFILE_EXCL);
    const handle=await fs.open(copy,'r+');try{await handle.sync();}finally{await handle.close();}
    const stat=await fs.lstat(copy);
    if (stat.size!==row.bytes || await digest(copy)!==row.sha256) throw unavailable();
  }
  const verify=async()=>{
    if (JSON.stringify(await inventory(root))!==JSON.stringify(before)) throw unavailable();
    for (const row of before) {
      const copy=path.join(destination,'files',row.path),stat=await fs.lstat(copy);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size!==row.bytes || await digest(copy)!==row.sha256) throw unavailable();
    }
  };
  await verify();
  await writeJson(path.join(destination,'manifest.json'),{schemaVersion:1,createdAt:Date.now(),files:before});
  return {verify,fileCount:before.length};
}
module.exports={preserveForUpdate};

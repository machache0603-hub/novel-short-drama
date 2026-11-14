'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {preserveForUpdate}=require('../app/update-preservation.cjs');

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-preserved-update-'));
 t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('mojian-preserved-update-'));await fs.rm(root,{recursive:true,force:true});});
 const paths=['executor-v1/connection.json','retained-connections-v1/old/connection.json','profile-pools/device/pool.json','profile-pools/device/profiles/records/profile_original.json','profile-pools/device/executors/profile_original/jobs/cv_original-1.json','profile-pools/device/executors/profile_original/reference-receipts/cv_original-1-0.json','profile-pools/device/executors/profile_original/upload-diagnostics/cv_original-1.json','profile-pools/device/executors/profile_original/media/cv_original-1.mp4','chrome-broker-v1/connections/device/connection.json','chrome-broker-v1/pools/device/executors/profile_chrome/jobs/cv_chrome-1.json'];
 for(const file of paths){const p=path.join(root,file);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,file.endsWith('.mp4')?Buffer.from('original cached result'):JSON.stringify({original:file,encryptedToken:'opaque fixture'}));}
 return{root,paths};
}

test('preservation reads back encrypted records, diagnostics, receipts and cached results without touching browser data',async t=>{
 const f=await fixture(t),browser=path.join(f.root,'profile-pools/device/profiles/browsers/profile_original');
 await fs.mkdir(browser,{recursive:true});await fs.writeFile(path.join(browser,'Cookies'),'must stay in place and must not be copied');
 const before=await Promise.all(f.paths.map(p=>fs.readFile(path.join(f.root,p))));
 const saved=await preserveForUpdate(f.root);assert.equal(saved.fileCount,f.paths.length);await saved.verify();
 const dirs=await fs.readdir(path.join(f.root,'update-preserved-v1'));assert.equal(dirs.length,1);
 const dir=path.join(f.root,'update-preserved-v1',dirs[0]),manifest=JSON.parse(await fs.readFile(path.join(dir,'manifest.json'),'utf8'));
 assert.equal(manifest.files.length,f.paths.length);assert.equal(JSON.stringify(manifest).includes('opaque fixture'),false);
 for(const[index,file]of f.paths.entries()){
  assert.deepEqual(await fs.readFile(path.join(f.root,file)),before[index]);assert.deepEqual(await fs.readFile(path.join(dir,'files',file)),before[index]);
 }
 assert.equal(await fs.readFile(path.join(browser,'Cookies'),'utf8'),'must stay in place and must not be copied');
 await assert.rejects(fs.access(path.join(dir,'files','profile-pools/device/profiles/browsers')));
});

test('a changed or newly appearing original file and a damaged backup prevent installation verification',async t=>{
 for(const mutation of ['change','new','backup']){
  const f=await fixture(t),saved=await preserveForUpdate(f.root);
  if(mutation==='change')await fs.writeFile(path.join(f.root,f.paths[0]),'changed');
  else if(mutation==='new')await fs.writeFile(path.join(f.root,'executor-v1/late-claim.json'),'late original intent');
  else{const [id]=await fs.readdir(path.join(f.root,'update-preserved-v1'));await fs.writeFile(path.join(f.root,'update-preserved-v1',id,'files',f.paths[0]),'damaged');}
  await assert.rejects(saved.verify());
 }
});

test('unreadable metadata and redirected task directories never produce an installation permit',async t=>{
 const f=await fixture(t),target=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-update-external-'));
 t.after(async()=>{assert.equal(path.dirname(target),path.resolve(os.tmpdir()));await fs.rm(target,{recursive:true,force:true});});
 await fs.symlink(target,path.join(f.root,'profile-pools','redirected'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(preserveForUpdate(f.root));
 await assert.rejects(fs.access(path.join(f.root,'update-preserved-v1')));
});

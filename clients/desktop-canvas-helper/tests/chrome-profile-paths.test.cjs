'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {LocalProfiles}=require('../app/local-profiles.cjs');
const {createChromeProfilePages}=require('../app/chrome-profile-pages.cjs');
test('清理拒绝指向配置根目录之外的目录联接，保留其内容',async t=>{
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-path-guard-')),root=path.join(base,'owned'),other=path.join(base,'other');
 const profiles=new LocalProfiles(root),profile=await profiles.create('chrome');
 await fs.mkdir(path.join(other,profile.id),{recursive:true});await fs.writeFile(path.join(other,profile.id,'keep.txt'),'keep');
 await fs.symlink(other,path.join(root,'browsers'),'junction');
 t.after(async()=>{await fs.unlink(path.join(root,'browsers'));await fs.rm(base,{recursive:true,force:true});});
 const pages=createChromeProfilePages({profiles});
 await assert.rejects(pages.clear(profile),/profile_identity_conflict/);
 assert.equal(await fs.readFile(path.join(other,profile.id,'keep.txt'),'utf8'),'keep');
});

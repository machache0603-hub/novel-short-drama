'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {LocalProfiles}=require('../app/local-profiles.cjs');

async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'mojian-profiles-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return new LocalProfiles(root);}
const job=(id,sessionId)=>({id,attempt:1,sessionId});
test('独立配置固定 UUID 与指纹种子，清理不改变身份和提交记录',async t=>{
 const profiles=await fixture(t),a=await profiles.create('electron'),b=await profiles.create('electron');
 assert.notEqual(a.id,b.id);assert.notEqual(a.fingerprintSeed,b.fingerprintSeed);
 assert.notEqual(profiles.partition(a.id),profiles.partition(b.id));
 const one=job('cv_first',a.id),two=job('cv_second',a.id);
 await profiles.bind(a.id,one);await profiles.bind(a.id,two);
 await profiles.submitted(a.id,one);await profiles.submitted(a.id,one);await profiles.submitted(a.id,two);
 const retired=await profiles.load(a.id);assert.equal(retired.retired,true);assert.equal(Object.keys(retired.submissions).length,2);
 await assert.rejects(profiles.bind(a.id,job('cv_third',a.id)),/profile_identity_conflict/);
 const steps=[];
 const result=await profiles.clear(a.id,{permit:async id=>({sessionId:id,allowed:true}),getJob:async j=>({...j,reclaimable:true}),hasActive:()=>false,closePages:async()=>steps.push('close'),clearBrowserData:async()=>steps.push('clear'),acknowledge:async id=>{steps.push('ack');return {sessionId:id,allowed:true,closed:true};}});
 assert.deepEqual(steps,['close','clear','ack']);assert.equal(result.cleared,true);
 assert.equal(result.fingerprintSeed,a.fingerprintSeed);assert.equal(Object.keys(result.submissions).length,2);
 await assert.rejects(profiles.create('electron',a.id),/profile_identity_conflict/);
});
test('活动、未知和仅结束本站等待的原任务均不能清 Cookie 或缓存',async t=>{
 const profiles=await fixture(t),p=await profiles.create('chrome'),j=job('cv_original',p.id);
 await profiles.bind(p.id,j);let clears=0;
 const options={permit:async id=>({sessionId:id,allowed:true}),getJob:async()=>({...j,reclaimable:false,phase:'stopped'}),hasActive:()=>false,closePages:async()=>{},clearBrowserData:async()=>clears++,acknowledge:async()=>{}};
 await assert.rejects(profiles.clear(p.id,options),/profile_not_reclaimable/);assert.equal(clears,0);
 await assert.rejects(profiles.clear(p.id,{...options,hasActive:()=>true}),/profile_active/);assert.equal(clears,0);
 await assert.rejects(profiles.clear(p.id,{...options,getJob:async()=>null}),/profile_not_reclaimable/);assert.equal(clears,0);
});
test('清理回执丢失保留 cleaning 检查点，重启不创建替代配置',async t=>{
 const profiles=await fixture(t),p=await profiles.create('electron');
 const options={permit:async id=>({sessionId:id,allowed:true}),getJob:async()=>null,hasActive:()=>false,closePages:async()=>{},clearBrowserData:async()=>{},acknowledge:async()=>{throw Error('offline');}};
 await assert.rejects(profiles.clear(p.id,options),/offline/);
 const saved=await profiles.load(p.id);assert.equal(saved.cleaning,true);assert.equal(saved.cleared,false);assert.equal(saved.fingerprintSeed,p.fingerprintSeed);
 await assert.rejects(profiles.clear(p.id,{...options,acknowledge:async id=>({sessionId:id,allowed:true,closed:false})}),/profile_cleanup_unconfirmed/);
 assert.equal((await profiles.load(p.id)).cleared,false);
 await assert.rejects(profiles.bind(p.id,job('cv_new',p.id)),/profile_identity_conflict/);
});
test('配置路径拒绝跨目录、旧分区和非法任务归属',async t=>{
 const profiles=await fixture(t),p=await profiles.create('chrome');
 assert.throws(()=>profiles.file('../Default'),/invalid_profile_identity/);
 assert.throws(()=>profiles.browserDirectory('canvas-protocol-v1/../../'),/invalid_profile_identity/);
 await assert.rejects(profiles.bind(p.id,job('cv_other','another_session_123456')),/profile_identity_conflict/);
});

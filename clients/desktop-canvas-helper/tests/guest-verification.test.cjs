'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { parseArgs, cookieSummary, assertRequestMode, assertRestorable, WriteLedger, createDirectory, safeReason, numericDiagnostic, guestOriginEvidence } = require('../scripts/guest-verify.cjs');

test('verification defaults to inspection and generation is only explicit', () => {
  assert.equal(parseArgs([]).mode, 'inspect');
  assert.equal(parseArgs(['--generate']).mode, 'generate');
  assert.equal(parseArgs(['--restore', 'test']).mode, 'restore');
  assert.equal(parseArgs(['--inspect-media','test']).mode,'inspect-media');
  assert.equal(parseArgs(['--generate','--continue','test']).mode,'generate');
  assert.equal(parseArgs(['--generate','--resume-preparation','test']).mode,'generate');
  for (const args of [['--generate','--restore','test'], ['--restore','test','--out','output'], ['--continue','test'], ['--inspect-ms','0'], ['--cookies','secret']]) assert.throws(() => parseArgs(args));
});
test('inspection and restoration cannot invoke a mutation', () => {
  for (const endpoint of ['/creativity/canvas_workspace/doc/create','/creativity/canvas_workspace/doc/actions','/creativity/canvas_workspace/tool/exec']) {
    assert.throws(() => assertRequestMode('inspect', endpoint), { reason: 'restoration_write_blocked' });
    assert.throws(() => assertRequestMode('restore', endpoint), { reason: 'restoration_write_blocked' });
    assert.throws(() => assertRequestMode('inspect-media', endpoint), { reason: 'restoration_write_blocked' });
  }
  assertRequestMode('restore', '/creativity/canvas_workspace/doc/get');
  assert.throws(()=>assertRequestMode('inspect-media','/creativity/canvas_workspace/doc/get'),{reason:'restoration_write_blocked'});
});
test('cookie and exception diagnostics never contain credential values', () => {
  const value = cookieSummary([{ name:'sessionid',value:'do-not-record' },{ name:'visitor_id',value:'private' }]);
  assert.deepEqual(value, { count:2,names:['sessionid','visitor_id'],authenticationLikeNames:['sessionid'] });
  assert.equal(JSON.stringify(value).includes('do-not-record'), false);
  assert.equal(safeReason(Error('Bearer private-token https://private.test/?signature=secret')), 'worker_error');
  assert.deepEqual(numericDiagnostic({httpStatus:403,businessCode:123,body:'secret',cookie:'secret'}),{httpStatus:403,businessCode:123});
});
test('restore requires the original generation identity and never accepts preparation-only jobs', () => {
  const job={id:'cv_guest_original',attempt:1},checkpoint={schemaVersion:1,jobId:job.id,attempt:1,stage:'accepted',workspaceId:'workspace',conversationId:'conversation',itemId:'node',requestId:'request'};
  assertRestorable(job, checkpoint);
  for (const replacement of [{jobId:'other'},{attempt:2},{stage:'node_ready'},{requestId:''}]) assert.throws(() => assertRestorable(job,{...checkpoint,...replacement}), {reason:'restore_identity_missing'});
});
test('one durable write grant survives concurrency and process restart', async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'guest-ledger-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const job={id:'cv_guest_once',attempt:1},cp={jobId:job.id,attempt:1,stage:'exec_intent'};
  const ledger=new WriteLedger(path.join(dir,'write-grants.json'),job,'generate');let permitted=0;
  const replies=await Promise.all(Array.from({length:16},()=>ledger.authorize(cp,async()=>{permitted++;})));
  assert.equal(replies.filter(Boolean).length,1);assert.equal(permitted,1);
  assert.equal(await new WriteLedger(path.join(dir,'write-grants.json'),job,'generate').authorize(cp),false);
});
test('separate verification instances also compete for a single durable grant', async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'guest-multiple-ledger-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const job={id:'cv_guest_once',attempt:1},cp={jobId:job.id,attempt:1,stage:'create_intent'},file=path.join(dir,'grants.json');
  const replies=await Promise.all(Array.from({length:16},()=>new WriteLedger(file,job,'generate').authorize(cp)));
  assert.equal(replies.filter(Boolean).length,1);
});
test('lost write-permission acknowledgement consumes permission without retry', async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'guest-grant-loss-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const job={id:'cv_guest_once',attempt:1},cp={jobId:job.id,attempt:1,stage:'create_intent'},file=path.join(dir,'grants.json');
  await assert.rejects(new WriteLedger(file,job,'generate').authorize(cp,async()=>{throw Error('lost');}));
  assert.equal(await new WriteLedger(file,job,'generate').authorize(cp),false);
  assert.equal(await new WriteLedger(file,job,'restore').authorize({...cp,stage:'node_intent'}),false);
});
test('each new inspection gets its own empty profile and arbitrary restore directories are rejected', async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'guest-directory-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const first=await createDirectory({mode:'inspect',out:dir}),second=await createDirectory({mode:'inspect',out:dir});
  assert.notEqual(first,second);assert.deepEqual(await fs.readdir(path.join(first,'profile')),[]);
  assert.equal(await createDirectory({mode:'restore',restore:first}),first);
  await assert.rejects(createDirectory({mode:'restore',restore:dir}));
});
test('generation continuation reuses only a clean inspection and cannot run twice', async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'guest-continuation-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const run=await createDirectory({mode:'inspect',out:dir});
  await fs.writeFile(path.join(run,'report.json'),JSON.stringify({mode:'inspect',outcome:'inspected',environmentReady:true,initialCookies:{count:0},noLoginInteraction:true,noImportedCredentials:true,transport:{allowedWrites:0},finalCookies:{authenticationLikeNames:[]}}));
  assert.equal(await createDirectory({mode:'generate',continue:run}),run);
  await fs.writeFile(path.join(run,'write-grants.json'),'{}');
  await assert.rejects(createDirectory({mode:'generate',continue:run}),/guest_environment_not_fresh/);
});
test('a read-only restoration can preserve original guest provenance without treating current cookies as a new identity', () => {
  const original={mode:'generate',originInitialCookies:{count:0},initialCookies:{count:12},noLoginInteraction:true,noImportedCredentials:true};
  assert.equal(guestOriginEvidence(original),true);
  assert.equal(guestOriginEvidence({...original,noImportedCredentials:false}),false);
  assert.equal(guestOriginEvidence({...original,originInitialCookies:{count:1}}),false);
  assert.equal(guestOriginEvidence({...original,mode:'inspect'}),false);
});
test('launch-only failure can resume the exact original job without changing identity', async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'guest-preparation-resume-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const run=await createDirectory({mode:'inspect',out:dir});
  await fs.writeFile(path.join(run,'report.json'),JSON.stringify({mode:'inspect',initialCookies:{count:0},finalCookies:{authenticationLikeNames:[]}}));
  await fs.writeFile(path.join(run,'generation-report.json'),JSON.stringify({mode:'generate',stage:'runtime_launch',outcome:'not_verified',initialCookies:null,finalCookies:null,environmentReady:false,phases:[],protocolResponses:[]}));
  await fs.writeFile(path.join(run,'job.json'),JSON.stringify({id:'cv_guest_original',attempt:1,model:'seedance-2.0-fast'}));
  assert.equal(await createDirectory({mode:'generate',resumePreparation:run}),run);
  await fs.writeFile(path.join(run,'write-grants.json.exec_intent.grant'),'consumed');
  await assert.rejects(createDirectory({mode:'generate',resumePreparation:run}),/guest_environment_not_fresh/);
});

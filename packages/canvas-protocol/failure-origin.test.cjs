'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runJob, safeDiagnostic } = require('./core.js');
const { mergeUploadDiagnostic } = require('./references.js');

test('checkpoint persistence failure keeps the first safe origin and cannot dispatch a write', async () => {
  let writes = 0, permits = 0;
  const diagnostic={failureSource:'event_report',httpStatus:503,businessCode:10000};
  await assert.rejects(runJob({
    job:{id:'cv_origin',attempt:1,model:'seedance-2.0-fast',prompt:'fixture',params:{mode:'text',durationSec:5,aspectRatio:'16:9'}},
    request:async()=>{writes++;},authorizeWrite:async()=>{permits++;return true;},
    persist:async()=>{throw Object.assign(Error('private'),{diagnostic:{...diagnostic,path:'C:/private',token:'private'}});}
  }), error => { assert.equal(error.reason,'storage_unknown'); assert.deepEqual(error.diagnostic,diagnostic); return true; });
  assert.equal(writes,0); assert.equal(permits,0);
});

test('later journal classification cannot replace an earlier report origin or its HTTP evidence', () => {
  const merged=mergeUploadDiagnostic({stage:'reference_upload',failureSource:'event_report',httpStatus:503,businessCode:10000},
    {stage:'reference_upload',failureSource:'diagnostic_save',uploadState:'journal_write_failed',httpStatus:400});
  assert.deepEqual(safeDiagnostic(merged),{httpStatus:503,businessCode:10000,stage:'reference_upload',failureSource:'event_report',uploadState:'journal_write_failed'});
  assert.equal(safeDiagnostic({failureSource:'private',token:'private'}),undefined);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { persistenceFailure, persistChecked } = require('../app/persistence-errors.cjs');
const protocol = require('../../../packages/canvas-protocol/core.js');
const { createSerialQueue } = require('../../../packages/canvas-protocol/reference-transfer.js');

test('state reporting keeps its HTTP origin when a closed serial queue rejects a later journal action', async () => {
  const queue = createSerialQueue(); let journalRan = false;
  const upstream = Object.assign(Error('private response path token'), { diagnostic:{httpStatus:503,businessCode:10000,body:'private'} });
  let first;
  await queue(() => persistChecked('event_report', () => { throw upstream; })).catch(error => { first = error; });
  await queue(() => { journalRan = true; }).catch(error => {
    const next = persistenceFailure(error, 'diagnostic_save');
    assert.deepEqual(next.diagnostic, {httpStatus:503,businessCode:10000,failureSource:'event_report'});
    assert.doesNotMatch(JSON.stringify(next), /private|token/);
  });
  assert.equal(journalRan, false); assert.equal(first.reason, 'storage_unknown');
});

test('real checkpoint, receipt and diagnostic failures have distinct safe origins', async () => {
  for (const source of ['checkpoint_save','receipt_save','diagnostic_save']) {
    await assert.rejects(persistChecked(source, () => { throw Error('C:/private/path'); }), error => {
      assert.deepEqual(error.diagnostic, {failureSource:source});
      assert.equal(error.message, 'storage_unknown'); return true;
    });
  }
  assert.equal(protocol.safeDiagnostic({failureSource:'C:/private/path'}), undefined);
  const stop = Object.assign(Error('stopped'), {reason:'stopped'});
  assert.equal(persistenceFailure(stop, 'event_report'), stop);
});

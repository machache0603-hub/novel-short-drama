'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createObserver } = require('./progress.js');
const cp = { workspaceId: 'workspace', itemId: 'node' };
const settle = () => new Promise(resolve => setImmediate(resolve));
test('guest and unavailable observers never open a conversation or delay the writer', async () => {
  let opens = 0, probes = 0, time = 0;
  const reader = createObserver({ probe: async () => { probes++; return { state: 'unavailable' }; }, open: async () => { opens++; }, read: async () => assert.fail('no page'), close: async () => {}, now: () => time });
  assert.equal(await reader.sample(cp), undefined); await settle();
  await reader.sample(cp); assert.equal(probes, 1);
  time = 15000; await reader.sample(cp); await settle();
  assert.equal(probes, 2); assert.equal(opens, 0); await reader.dispose();
});
test('only the matching native node supplies finite percentages, including zero and 100', async () => {
  let result, closes = 0;
  const reader = createObserver({ probe: async () => ({ state: 'can_open' }), open: async () => 'owned-page', read: async () => result, close: async () => { closes++; } });
  await reader.sample(cp); await settle();
  for (const generationPercent of [0, 37.5, 100]) {
    result = { state: 'observed', ...cp, generationPercent };
    assert.equal(await reader.sample(cp), generationPercent);
  }
  for (const patch of [{ workspaceId: 'other' }, { itemId: 'other' }, { state: 'unavailable' }, { generationPercent: NaN }, { generationPercent: -1 }, { generationPercent: 101 }, { generationPercent: '37' }]) {
    result = { state: 'observed', ...cp, generationPercent: 37, ...patch };
    assert.equal(await reader.sample(cp), undefined);
  }
  await reader.dispose(); assert.equal(closes, 1); assert.equal(await reader.sample(cp), undefined);
});
test('a late page opening is closed after disposal and cannot report progress', async () => {
  let finish, closes = 0;
  const reader = createObserver({ probe: async () => ({ state: 'can_open' }), open: () => new Promise(resolve => { finish = resolve; }), read: async () => assert.fail('disposed'), close: async page => { assert.equal(page, 'late-page'); closes++; } });
  await reader.sample(cp); await settle(); await reader.dispose(); finish('late-page'); await settle();
  assert.equal(closes, 1); assert.equal(await reader.sample(cp), undefined);
});

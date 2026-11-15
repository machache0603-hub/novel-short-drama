'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateCapacity, actionError, createActions } = require('../ui/feedback.js');
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('capacity rejects the misleading 30 draft, blank and fractional values without changing the 1–16 contract', () => {
  for (const value of ['30', '', ' ', '1.5', '-1', '0', '17', 'Infinity', '1e1', '0x10']) {
    const result = validateCapacity(value); assert.equal(result.ok, false); assert.match(result.message, /1～16/);
  }
  for (const value of ['1', '3', '16', ' 12 ']) assert.deepEqual(validateCapacity(value), { ok:true, value:Number(value) });
});

test('contextual errors recognize closed IPC sentinel codes and never echo unknown exceptions or secrets', () => {
  assert.match(actionError(Error("Error invoking remote method 'canvas-helper:profile-capacity': Error: not_connected"), 'fallback'), /先完成.*配对/);
  assert.match(actionError(Error('invalid_profile_capacity'), 'fallback'), /1～16/);
  const secret = 'C:/private/token.json?token=secret';
  assert.equal(actionError(Error(secret), '保存尚未确认'), '保存尚未确认');
  assert.equal(actionError(Error('invalid_profile_capacity ' + secret), 'fallback'), 'fallback');
});

test('a pending action is dispatched once across repeated clicks and stays locked after its slow status', async () => {
  const wait = deferred(), timers = [], notices = []; let calls = 0, changes = 0, clears = 0;
  const actions = createActions({ changed:() => changes++, slow:key => notices.push(key), setTimer:fn => { timers.push(fn); return 42; }, clearTimer:id => { assert.equal(id, 42); clears++; } });
  const first = actions.run('capacity', () => { calls++; return wait.promise; });
  const second = actions.run('capacity', () => { calls++; });
  assert.equal(first, second); assert.equal(actions.busy('capacity'), true);
  await Promise.resolve(); assert.equal(calls, 1);
  timers[0](); assert.deepEqual(notices, ['capacity']); assert.equal(actions.busy('capacity'), true);
  assert.equal(actions.run('capacity', () => calls++), first);
  wait.resolve(16); await first;
  assert.equal(actions.busy('capacity'), false); assert.equal(changes, 2); assert.equal(clears, 1); assert.equal(calls, 1);
  timers[0](); assert.deepEqual(notices, ['capacity']);
});

test('independent buttons do not share a lock, and failure unlocks only after the contextual feedback settles', async () => {
  const one = deferred(), two = deferred(), feedback = deferred(); const errors = [];
  const actions = createActions({ setTimer:() => 1, clearTimer:() => {} });
  const first = actions.run('open', () => one.promise, { failure:async error => { errors.push(error.message); await feedback.promise; } });
  const second = actions.run('copy', () => two.promise);
  assert.equal(actions.busy('open'), true); assert.equal(actions.busy('copy'), true);
  one.reject(Error('fixture_error')); two.resolve(); await second;
  assert.equal(actions.busy('copy'), false); assert.equal(actions.busy('open'), true);
  feedback.resolve(); await first;
  assert.equal(actions.busy('open'), false); assert.deepEqual(errors, ['fixture_error']);
});

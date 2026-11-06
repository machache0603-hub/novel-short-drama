import test from 'node:test'
import assert from 'node:assert/strict'
import { activateTaskTab } from '../doubao-browser/task-tab.js'

test('activation restores only the task window even when its focus flag is stale', async () => {
  const calls = []
  let window = { focused: false, state: 'minimized' }
  globalThis.chrome = {
    tabs: { update: async (id, patch) => calls.push(['tab', id, patch]) },
    windows: { get: async id => { assert.equal(id, 20); return window }, update: async (id, patch) => calls.push(['window', id, patch]) },
  }
  await activateTaskTab({ id: 10, windowId: 20, active: false })
  assert.deepEqual(calls, [['tab', 10, { active: true }], ['window', 20, { focused: true, state: 'normal' }]])
  calls.length = 0
  window = { focused: true, state: 'normal' }
  await activateTaskTab({ id: 10, windowId: 20, active: true })
  assert.deepEqual(calls, [['tab', 10, { active: true }], ['window', 20, { focused: true }]])
})

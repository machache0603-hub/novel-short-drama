import test from 'node:test'
import assert from 'node:assert/strict'
import { nextRecovery, recoveryDelay, RECOVERY_LIMIT_MS } from '../doubao-browser/automatic-recovery.js'

test('bounded backoff is persisted and does not reset when the error wording changes', () => {
  let now = 100, state
  for (const code of ['page_changed', 'page_connection', 'editor_not_ready', 'controls_not_ready', 'connection']) {
    state = nextRecovery(structuredClone(state), { code, step: 'configure' }, 'prepare', now)
    assert.equal(state.startedAt, 100)
    assert.ok(recoveryDelay({ automaticRecovery: state }, now) > 0)
    assert.ok(recoveryDelay({ automaticRecovery: state }, now) <= 10000)
    now = state.nextAt
  }
  assert.equal(state.attempts, 5)
  assert.equal(nextRecovery(state, { code: 'page_connection' }, 'prepare', 100 + RECOVERY_LIMIT_MS), null)
  assert.equal(nextRecovery(state, { code: 'page_connection' }, 'observe', 100 + RECOVERY_LIMIT_MS).attempts, 1)
})

test('unknown results, permissions, login and permanent errors never authorize an automatic repeat', () => {
  for (const code of ['uncertain', 'canvas_uncertain', 'verification', 'login', 'model_access', 'parameters', 'quota_exhausted', 'preparation_storage', 'reference_upload', 'execution_window', 'window_minimized']) {
    assert.equal(nextRecovery(undefined, { code }, 'prepare', 1), null, code)
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { preferredCanvas, canvasCacheUpdate } from '../doubao-browser/canvas-cache.js'

const oldURL = 'https://www.doubao.com/chat/123'
const newURL = 'https://www.doubao.com/chat/456'
const job = { id: 'job', canvasCache: { url: oldURL, revision: 3 } }

test('server canvas takes priority and a cleared cache does not revive local storage', () => {
  assert.equal(preferredCanvas(job, newURL), oldURL)
  assert.equal(preferredCanvas(job, ''), oldURL)
  assert.equal(preferredCanvas({ canvasCache: { url: '', revision: 4 } }, oldURL), '')
  assert.equal(preferredCanvas({ canvasCache: { url: '', revision: 0 } }, oldURL), oldURL)
})
test('only verified readiness or explicit rejection changes the server record', () => {
  for (const errorCode of ['login', 'verification', 'page_changed', 'canvas_timeout']) {
    assert.equal(canvasCacheUpdate(job, { phase: 'checking', errorCode }), null)
  }
  assert.equal(canvasCacheUpdate(job, { phase: 'checking', candidates: [oldURL] }), null)
  assert.deepEqual(canvasCacheUpdate(job, { phase: 'checking', checkedURLs: [oldURL] }), { jobId: 'job', url: '', expectedRevision: 3 })
  assert.deepEqual(canvasCacheUpdate(job, { phase: 'ready', sessionURL: newURL }), { jobId: 'job', url: newURL, expectedRevision: 3 })
  assert.equal(canvasCacheUpdate(job, { phase: 'ready', sessionURL: oldURL }), null)
  assert.deepEqual(canvasCacheUpdate(job, { phase: 'ready', sessionURL: newURL, cacheRevision: 2 }), { jobId: 'job', url: newURL, expectedRevision: 2 }, 'an in-flight selection cannot silently overwrite a newer revision')
})

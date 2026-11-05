import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actionFor, siteOrigin, sessionURL, mediaOrigin } from '../doubao-browser/core.js'

test('submit intent survives reload and never prepares again', () => {
  const job = { id: 'one', phase: 'preparing' }
  assert.equal(actionFor(job), 'prepare')
  assert.equal(actionFor(job, { jobId: 'one', intent: true }), 'observe')
  for (const phase of ['submitting', 'accepted', 'generating', 'downloading', 'saving']) {
    assert.equal(actionFor({ ...job, phase }), 'reconcile')
    assert.equal(actionFor({ ...job, phase }, { jobId: 'one' }), 'observe')
  }
  assert.equal(actionFor({ ...job, phase: 'attention' }, { jobId: 'one' }), 'attention')
})
test('site grants never allow insecure remote origins or credential URLs', () => {
  assert.equal(siteOrigin('https://canvas.example/'), 'https://canvas.example')
  assert.equal(siteOrigin('http://localhost:5173'), 'http://localhost:5173')
  for (const input of ['http://example.com', 'https://x:y@example.com', 'https://example.com/api', 'javascript:alert(1)']) assert.throws(() => siteOrigin(input))
})
test('only pinned Doubao conversations and HTTPS media are accepted', () => {
  assert.equal(sessionURL('https://www.doubao.com/chat/123'), 'https://www.doubao.com/chat/123')
  for (const input of ['https://evil.com/chat/123', 'https://www.doubao.com/chat/create-video', 'https://www.doubao.com/chat/123?token=abc']) assert.equal(sessionURL(input), '')
  assert.equal(mediaOrigin('https://media.example/video.mp4?signature=123'), 'https://media.example/*')
  for (const input of ['http://media.example/v.mp4', 'https://127.0.0.1/x', 'https://x:y@media.example/v', 'file:///a']) assert.throws(() => mediaOrigin(input))
})

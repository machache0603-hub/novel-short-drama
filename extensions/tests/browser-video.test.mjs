import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VIDEO_PAGE, actionFor, entryURL, legacyVideoPage, siteOrigin, sessionURL, mediaOrigin } from '../doubao-browser/core.js'

test('submit intent survives reload and never prepares again', () => {
  const job = { id: 'one', phase: 'preparing' }
  assert.equal(actionFor(job), 'prepare')
  assert.equal(actionFor(job, { jobId: 'one', intent: true }), 'observe')
  for (const phase of ['submitting', 'accepted', 'generating', 'downloading', 'saving']) {
    assert.equal(actionFor({ ...job, phase }), 'reconcile')
    assert.equal(actionFor({ ...job, phase }, { jobId: 'one' }), 'observe')
  }
  assert.equal(actionFor({ ...job, phase: 'attention' }, { jobId: 'one' }), 'attention')
  assert.equal(actionFor({ ...job, submissionStarted: true }, { jobId: 'one' }), 'observe')
  assert.equal(actionFor({ ...job, submissionStarted: true }), 'reconcile')
})
test('site grants never allow insecure remote origins or credential URLs', () => {
  assert.equal(siteOrigin('https://canvas.example/'), 'https://canvas.example')
  assert.equal(siteOrigin('http://localhost:5173'), 'http://localhost:5173')
  for (const input of ['http://example.com', 'https://x:y@example.com', 'https://example.com/api', 'javascript:alert(1)']) assert.throws(() => siteOrigin(input))
})
test('only pinned Doubao conversations and HTTPS media are accepted', () => {
  assert.equal(sessionURL('https://www.doubao.com/chat/123'), 'https://www.doubao.com/chat/123')
  for (const input of ['https://evil.com/chat/123', VIDEO_PAGE, 'https://www.doubao.com/chat/create-video', 'https://www.doubao.com/chat/workspace', 'https://user:secret@www.doubao.com/chat/123', 'https://www.doubao.com/chat/123?token=abc']) assert.equal(sessionURL(input), '')
  assert.equal(mediaOrigin('https://media.example/video.mp4?signature=123'), 'https://media.example/*')
  for (const input of ['http://media.example/v.mp4', 'https://127.0.0.1/x', 'https://x:y@media.example/v', 'file:///a']) assert.throws(() => mediaOrigin(input))
})
test('new tasks use the verified homepage, never the obsolete video route', () => {
  assert.equal(VIDEO_PAGE, 'https://www.doubao.com/chat/')
  for (const url of [VIDEO_PAGE, 'https://www.doubao.com/', 'https://www.doubao.com/chat', 'https://www.doubao.com/chat/?from_login=1', 'https://www.doubao.com/chat?from_login=1']) assert.equal(entryURL(url), true)
  for (const url of ['https://www.doubao.com/chat/create-video', 'https://www.doubao.com/chat/123', 'https://www.doubao.com/chat/?next=other', 'https://evil.com/chat/', 'https://u:p@www.doubao.com/chat/']) assert.equal(entryURL(url), false)
  assert.equal(legacyVideoPage('https://www.doubao.com/chat/create-video'), true)
  assert.equal(legacyVideoPage('https://www.doubao.com/chat/123'), false)
  for (const suffix of ['?from_login=0', '?from_login=1&next=other', '?from_login=1#from', '?from_login=1&from_login=1']) assert.equal(entryURL(VIDEO_PAGE + suffix), false)
  assert.equal(sessionURL('https://www.doubao.com/chat/123?from_login=1'), '', 'home query is not a canvas receipt')
})

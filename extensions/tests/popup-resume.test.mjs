import test from 'node:test'
import assert from 'node:assert/strict'
import { createResumeAction, resumePresentation } from '../doubao-browser/popup-resume.js'

const permission = 'https://media.example/*'
function fixture(overrides = {}) {
  const value = { state: { job: { id: 'original', attempt: 2, phase: 'attention' }, local: { downloadPermission: permission } }, calls: [], messages: [], busy: [] }
  value.resume = createResumeAction({
    getState: () => value.state,
    requestPermission: async request => { value.calls.push(['permission', request]); return true },
    send: async message => { value.calls.push(['send', message]) }, refresh: async () => {},
    showMessage: (message, kind) => value.messages.push([message, kind]),
    setBusy: busy => value.busy.push(busy), ...overrides,
  })
  return value
}

test('permission is requested within the click before resuming only the original job', async () => {
  let inClick = true
  const value = fixture({ requestPermission: async request => {
    assert.equal(inClick, true, 'no async message or contains call may consume the click gesture first')
    assert.deepEqual(request, { origins: [permission] })
    assert.equal(value.calls.length, 0)
    return true
  } })
  assert.equal(resumePresentation(value.state).label, '授权并继续回传')
  const done = value.resume(); inClick = false; await done
  assert.deepEqual(value.calls, [['send', { type: 'continue', jobId: 'original', attempt: 2 }]])
  assert.deepEqual(value.busy, [true, false])
})

test('denied or failed permission leaves the task paused and the button retryable', async () => {
  let mode = 'deny'
  const value = fixture({ requestPermission: async () => {
    if (mode === 'error') throw Error('private URL https://media.example/?secret=value')
    return mode === 'grant'
  } })
  await value.resume()
  assert.equal(value.calls.length, 0)
  assert.match(value.messages.at(-1)[0], /保持暂停/)
  mode = 'error'; await value.resume()
  assert.equal(value.calls.length, 0)
  assert.match(value.messages.at(-1)[0], /未能申请/)
  assert.doesNotMatch(JSON.stringify(value.messages), /secret|https:/)
  mode = 'grant'; await value.resume()
  assert.equal(value.calls.length, 1)
  assert.deepEqual(value.busy, [true, false, true, false, true, false])
})

test('rapid repeated clicks cannot request twice or resume a different job after authorization', async () => {
  let allow, requests = 0
  const value = fixture({ requestPermission: () => { requests++; return new Promise(resolve => { allow = resolve }) } })
  const first = value.resume(); await value.resume()
  assert.equal(requests, 1)
  value.state = { ...value.state, job: { ...value.state.job, attempt: 3 } }
  allow(true); await first
  assert.equal(value.calls.length, 0)
  assert.match(value.messages.at(-1)[0], /任务状态已变化/)
  assert.deepEqual(value.busy, [true, false])
})

test('known authorized tasks continue without another permission request and terminal tasks stay stopped', async () => {
  const value = fixture()
  value.state.local = {}
  assert.equal(resumePresentation(value.state).label, '继续检查 / 重试回传')
  await value.resume()
  assert.equal(value.calls.length, 1)
  assert.equal(value.calls[0][0], 'send')
  for (const phase of ['stopped', 'done', 'failed']) {
    value.state.job.phase = phase
    assert.equal(resumePresentation(value.state).disabled, true)
    await value.resume()
  }
  assert.equal(value.calls.length, 1)
})

test('download authorization cannot widen to all hosts or leak a signed URL in errors', async () => {
  for (const unsafe of ['https://*/*', 'https://*.example/*', 'http://media.example/*', 'https://media.example/video?secret=value']) {
    const value = fixture()
    value.state.local.downloadPermission = unsafe
    await value.resume()
    assert.equal(value.calls.length, 0)
    assert.doesNotMatch(JSON.stringify(value.messages), /secret|https:/)
  }
})

test('resume failures stay visible while a missed refresh cannot falsely report transfer failure', async () => {
  const failed = fixture({ send: async () => { throw Error('raw upstream details') } })
  await failed.resume()
  assert.match(failed.messages.at(-1)[0], /继续检查未成功/)
  assert.doesNotMatch(JSON.stringify(failed.messages), /upstream/)
  const started = fixture({ refresh: async () => { throw Error('temporary status failure') } })
  await started.resume()
  assert.equal(started.calls.filter(([type]) => type === 'send').length, 1)
  assert.equal(started.messages.at(-1)[1], 'info')
})

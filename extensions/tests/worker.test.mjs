import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

test('worker resumes existing videos and automatically prepares a Work canvas for new tasks', async () => {
  const values = {}; let listener, alarm; let job = null; let submits = 0, downloads = 0, hasDocument = false
  let tabURL = 'https://www.doubao.com/chat/session', canvasSubmits = 0, canvasSubmitted = false, openedTabs = 0
  let cache = { url: '', revision: 0 }, cacheWrites = 0, loseCacheResponse = true, nodeFailure = false, nodeFailureCode = 'content_review'
  const phases = [], batchJobs = new Map()
  let tabActive = false, activations = 0
  let executionAnchor, windowCreates = 0
  let canvasPaneOpen = true, canvasReopens = 0
  let nativeCanvasReady = true
  let missingURL = '', sidebarURLs = [], sessionChecks = 0, sessionReason = 'session_missing', sessionWaits = 0
  let generationPercent, loseProgressResponse = false, generationKey = 'a'.repeat(64), nodeCreates = 0
  let eventGate
  let configureFailures = 0, configureCode = 'editor_not_ready', loseNodeReply = false, createdNodeId = '', loseCommitReply = false
  let transferState, transferFails = false, downloadAllowed = true
  const get = async keys => Object.fromEntries((typeof keys === 'string' ? [keys] : keys).map(k => [k, structuredClone(values[k])]))
  globalThis.chrome = {
    storage: { local: { get, set: async v => Object.assign(values, structuredClone(v)), remove: async keys => keys.forEach(k => delete values[k]), setAccessLevel: async () => {} } },
    alarms: { create: async () => {}, onAlarm: { addListener: fn => { alarm = fn } } },
    runtime: { id: 'fixture', getURL: path => `chrome-extension://fixture/${path}`, onStartup: { addListener() {} }, onInstalled: { addListener() {} }, onMessage: { addListener: fn => { listener = fn } }, sendMessage: async message => {
      if (message.target === 'video-transfer-v2') {
        if (message.command === 'start') {
          if (transferFails) throw new Error('listener unavailable')
          downloads++
          transferState = { jobId: message.jobId, attempt: message.attempt, transferId: message.transferId, state: 'active', stage: 'download', startedAt: Date.now(), heartbeatAt: Date.now(), progressAt: Date.now(), receivedBytes: 10, totalBytes: 100 }
        }
        if (message.command === 'cancel' && transferState) transferState.state = 'error'
        return { protocol: 2, transfer: structuredClone(transferState) }
      }
      return { ok: true }
    } },
    permissions: { contains: async () => downloadAllowed },
    offscreen: { hasDocument: async () => hasDocument, createDocument: async () => { hasDocument = true } },
    scripting: { executeScript: async ({ func, args }) => {
      if (func?.name === 'canvasReadinessPage') return [{ result: { ok: true, ready: nativeCanvasReady && canvasSubmitted && canvasPaneOpen && tabURL !== missingURL, reason: nativeCanvasReady ? '' : 'canvas_runtime_not_ready', sessionURL: tabURL } }]
      if (func?.name === 'videoNodePage') {
        if (args[0] === 'plan-node') return [{ result: { ok: true, plan: { marker: 'fixture' } } }]
        return [{ result: await chrome.tabs.sendMessage(1, { channel: 'mojian-video-node-v1', command: args[0] === 'create-planned-node' ? 'create-node' : 'recover-node', payload: args[1] }) }]
      }
      if (func?.name === 'canvasSessionPage') {
        if (args[0].sessionURL !== missingURL) return [{ result: { ok: true, valid: true } }]
        assert.equal(args[0].sessionURL, missingURL); sessionChecks++
        return [{ result: sessionWaits-- > 0 ? { ok: true, waiting: true } : { ok: true, unavailable: true, reason: sessionReason } }]
      }
      return func?.name === 'videoRetryPage' ? [{ result: { ok: true, rejected: nodeFailure, generationKey, generationVersion: '5' } }] : []
    } },
    windows: { get: async () => ({ id: 2, type: 'normal', focused: false, state: 'normal' }), update: async () => { assert.equal(job?.pool, true, 'personal automatic work never focuses a window') },
      create: async options => { assert.equal(options.focused, false); windowCreates++; executionAnchor = { id: 8000, windowId: 2, url: options.url }; return { id: 2, tabs: [executionAnchor] } },
    },
    tabs: { query: async options => [...(!options.url && executionAnchor ? [executionAnchor] : []), ...(openedTabs ? [{ id: 1, windowId: 2, status: 'complete', url: tabURL }] : [])], update: async (_, { url, active }) => { if (url) tabURL = url; if (active !== undefined) { tabActive = active; if (active) activations++ } return { id: 1, windowId: 2, url: tabURL, status: 'complete', active: tabActive } }, create: async ({ url, active = false }) => { openedTabs++; tabURL = url; tabActive = active; return { id: 1, windowId: 2, url, active, status: 'complete' } }, get: async () => ({ id: 1, windowId: 2, status: 'complete', url: tabURL, active: tabActive }), sendMessage: async (_, message) => {
      if (message.channel === 'mojian-canvas') {
        if (job?.pool && !message.payload?.inspectOnly) assert.equal(tabActive, true, 'hosted preparation retains its existing activation')
        if (message.command === 'discover-canvases') return { ok: true, ready: true, urls: sidebarURLs }
        if (message.command === 'probe-canvas' && tabURL === missingURL) return { ok: true, ...(message.payload.inspectOnly ? { needsReveal: true } : { waiting: true, checkSession: true }) }
        if (message.command === 'probe-canvas') return canvasSubmitted && !canvasPaneOpen ? { ok: true, ...(message.payload.inspectOnly ? { needsReveal: true } : { openCanvas: true }) } : { ok: true, ready: canvasSubmitted, sessionURL: tabURL, notCanvas: !canvasSubmitted }
        if (message.command === 'open-existing-canvas') { canvasPaneOpen = true; canvasReopens++; return { ok: true } }
        if (message.command === 'prepare-work') { canvasSubmitted = false; return { ok: true, pageURL: tabURL } }
        if (message.command === 'select-canvas') return { ok: true }
        if (message.command === 'prepare-canvas-submit') return { ok: true, draft: 'create a canvas' }
        if (message.command === 'submit-canvas') { canvasSubmits++; canvasSubmitted = true; tabURL = 'https://www.doubao.com/chat/987654321'; return { ok: true } }
        return canvasSubmitted ? { ok: true, ready: true, sessionURL: tabURL } : { ok: true, needsSubmit: true }
      }
      if (message.channel === 'mojian-video-node-v1') {
        if (job?.pool && !['observe', 'watch-progress', 'unwatch-progress', 'recover-node'].includes(message.command)) assert.equal(tabActive, true, 'hosted preparation retains its existing activation')
        if (message.command === 'configure' && configureFailures-- > 0) return { ok: false, code: configureCode }
        if (message.command === 'create-node') {
          nodeCreates++; createdNodeId = message.payload.job.id + '-node'
          if (loseNodeReply) { loseNodeReply = false; throw new Error('lost creation reply') }
          return { ok: true, nodeId: createdNodeId }
        }
        if (message.command === 'recover-node') return { ok: true, nodeId: createdNodeId }
        if (message.command === 'commit') {
          submits++
          if (loseCommitReply) { loseCommitReply = false; throw new Error('lost commit reply') }
          return { ok: true, accepted: true }
        }
        if (message.command === 'observe' && !canvasPaneOpen) return { ok: false, code: 'page_changed' }
        if (message.command === 'observe') return { ok: true, accepted: true, generating: !nodeFailure, failed: nodeFailure, generationPercent, failureReason: nodeFailure ? nodeFailureCode : '', sessionURL: tabURL }
        return { ok: true }
      }
      if (['enter', 'prepare'].includes(message.command)) return { ok: true }
      if (message.command === 'commit') { submits++; return { ok: true, sessionURL: 'https://www.doubao.com/chat/session' } }
      return { ok: true, sessionURL: 'https://www.doubao.com/chat/session', videoURL: 'https://media.example/result.mp4' }
    } },
  }
  globalThis.fetch = async (raw, init) => {
    const path = new URL(raw).pathname; let data
    assert.equal(init.headers['X-Browser-Pool-Version'], '1')
    assert.equal(init.headers['X-Browser-Native-References-Version'], '1')
    if (job?.pool && !path.endsWith('/claim')) assert.equal(init.headers['X-Browser-Job-Attempt'], String(job.attempt))
    if (path.endsWith('/pair')) data = { token: 'test-token', deviceId: 'one' }
    else if (path.endsWith('/claim')) { if (job?.phase === 'queued') job.phase = 'preparing'; data = job ? { ...job, canvasCache: cache } : null }
    else if (init.method === 'GET' && path.includes('/jobs/')) data = batchJobs.get(path.split('/').at(-1)) || job
    else if (path.endsWith('/canvas')) {
      assert.equal(init.method, 'PUT')
      const request = JSON.parse(init.body)
      assert.equal(request.jobId, job.id)
      assert.equal(request.expectedRevision, cache.revision)
      cacheWrites++; cache = { url: request.url, revision: cache.revision + 1 }; data = cache
      if (loseCacheResponse) { loseCacheResponse = false; throw new Error('response lost after server save') }
    }
    else if (path.endsWith('/events')) {
      const event = JSON.parse(init.body); phases.push(event.phase)
      if (event.phase === 'failed') assert.ok(['preparing', 'accepted', 'generating'].includes(job.phase))
      job.phase = event.phase; job.errorCode = event.errorCode || ''
      if (event.delivery) job.delivery = { ...event.delivery, updatedAt: new Date().toISOString() }
      if (event.sessionUrl) job.sessionUrl = event.sessionUrl
      if (event.generationPercent != null) job.generationPercent = event.generationPercent
      data = null
      if (loseProgressResponse) { loseProgressResponse = false; throw Error('event persisted but response lost') }
    }
    else throw new Error('Unexpected network request')
    if (path.endsWith('/events') && eventGate) await eventGate
    return new Response(JSON.stringify({ code: 0, data }), { headers: { 'Content-Type': 'application/json' } })
  }
  await import('../doubao-browser/background.js')
  const message = value => new Promise(resolve => listener(value, { id: 'fixture', url: 'chrome-extension://fixture/popup.html' }, resolve))
  const tick = async () => { alarm({ name: 'video-queue' }); await wait(20) }
  await message({ type: 'pair', origin: 'https://canvas.example', code: 'one', name: 'test' }); await wait(20)
  values.canvasCreation = { id: 'legacy-standalone', phase: 'opening' }
  await tick(); await tick()
  assert.equal(openedTabs, 0, 'idle polling never starts a standalone canvas')
  assert.match((await message({ type: 'create-canvas' })).error, /网站视频任务块/)
  assert.match((await message({ type: 'bind-canvas', url: 'https://www.doubao.com/chat/123' })).error, /网站视频任务块/)
  assert.equal(openedTabs, 0)
  job = { id: 'br_test', phase: 'accepted', sessionUrl: 'https://www.doubao.com/chat/session', references: [], prompt: 'line one\nline two', params: { durationSec: 15, resolution: '720p', aspectRatio: '16:9' } }
  values.local = { jobId: job.id, intent: true, sessionURL: job.sessionUrl, tabId: 1 }
  await tick(); await tick(); await tick()
  assert.equal(activations, 0, 'polling an accepted video does not take browser focus')
  assert.equal(submits, 0); assert.equal(downloads, 1); assert.equal(values.local.transferring, true)
  await tick(); assert.equal(downloads, 1)
  transferState.state = 'error'; transferState.errorCode = 'download'
  await tick(); await tick(); assert.equal(downloads, 1); assert.equal(submits, 0)
  await message({ type: 'continue' }); await wait(20); await tick()
  assert.equal(downloads, 2); assert.equal(submits, 0)
  transferState = null
  await tick()
  assert.equal(job.phase, 'attention', 'an existing offscreen document without a transfer must pause')
  assert.equal(values.local.errorCode, 'download')
  transferFails = true
  await message({ type: 'continue' }); await wait(20); await tick()
  assert.equal(job.phase, 'attention', 'a lost start message cannot leave a fake downloading state')
  assert.equal(values.local.transferring, false)
  assert.equal(downloads, 2)
  transferFails = false; downloadAllowed = false
  await message({ type: 'continue' }); await wait(20); await tick()
  assert.equal(values.local.errorCode, 'download_permission')
  assert.equal(job.phase, 'attention', 'permission waiting is visible on the website')
  assert.match((await message({ type: 'continue', jobId: job.id, attempt: job.attempt || 0 })).error, /先允许/)
  assert.equal(values.local.errorCode, 'download_permission', 'an unauthorized retry cannot clear the pause')
  assert.equal(downloads, 2)
  downloadAllowed = true
  assert.match((await message({ type: 'continue', jobId: 'previous-job', attempt: 0 })).error, /任务状态已变化/)
  assert.match((await message({ type: 'continue', jobId: job.id, attempt: 9 })).error, /任务状态已变化/)
  assert.equal(downloads, 2, 'a stale popup cannot resume a later job or pool assignment')
  await message({ type: 'continue' }); await wait(20); await tick()
  assert.equal(downloads, 3)
  const activeTransfer = values.local.transfer.transferId
  await message({ type: 'continue' }); await wait(20); await tick()
  assert.equal(downloads, 3, 'continue never duplicates an active download')
  assert.equal(values.local.transfer.transferId, activeTransfer)
  transferState.progressAt = Date.now() - 121000
  await tick()
  assert.equal(values.local.errorCode, 'download_timeout')
  assert.equal(job.phase, 'attention')
  assert.equal(submits, 0, 'download recovery never resubmits a video generation')
  job.errorCode = 'download_timeout'
  values.local = { ...values.local, transfer: null, transferring: false, errorCode: '' }
  await tick()
  assert.equal(job.phase, 'attention', 'reloading a worker does not resume a server-paused download')
  assert.equal(downloads, 3)
  await message({ type: 'continue' }); await wait(20); await tick()
  assert.equal(downloads, 4, 'explicit continue recovers the original video only')
  assert.equal(submits, 0)
  job = { ...job, id: 'br_canvas', phase: 'queued', sessionUrl: undefined }
  nativeCanvasReady = false
  for (let i = 0; i < 12; i++) await tick()
  assert.equal(canvasSubmits, 1)
  assert.equal(nodeCreates, 0, 'new canvas shell cannot authorize node creation')
  assert.equal(cacheWrites, 0, 'new canvas shell cannot be saved as a verified cache')
  assert.equal(values.canvasCreation.sessionURL, tabURL, 'retain the created session while native runtime loads')
  nativeCanvasReady = true; values.canvasCreation.recovery = null
  for (let i = 0; i < 20; i++) await tick()
  assert.equal(job.phase, 'generating')
  assert.equal(values.local.errorCode, '')
  assert.equal(canvasSubmits, 1)
  assert.equal(values.canvasURL, 'https://www.doubao.com/chat/987654321')
  assert.equal(cache.url, values.canvasURL)
  assert.equal(cacheWrites, 1, 'a lost save response is recovered from the next claim without another write')
  assert.equal(values.local.canvasNodeId, 'br_canvas-node')
  assert.equal(values.local.sessionURL, cache.url, 'receipt is recorded only after the video submit')
  assert.equal(submits, 1, 'one submit to the bound video node')
  assert.equal(activations, 0, 'personal preparation never activates the user tab')
  assert.equal(windowCreates, 1, 'new personal tasks share one isolated execution window')
  tabActive = false
  const beforeObserve = activations
  await tick()
  assert.equal(activations, beforeObserve, 'generation polling leaves the user on their chosen page')
  const signal = (patch = {}) => new Promise(resolve => listener({ type: 'video-node-changed', jobId: job.id, nodeId: values.local.canvasNodeId, watchKey: values.local.progressWatchKey, ...patch }, { id: 'fixture', frameId: 0, tab: { id: 1 }, url: tabURL }, resolve))
  generationPercent = 18
  assert.equal((await signal({ nodeId: 'other' })).stop, true)
  await wait(200); assert.notEqual(job.generationPercent, 18)
  assert.equal((await signal()).accepted, true)
  await wait(200); assert.equal(job.generationPercent, 18, 'DOM notification syncs before the 30s fallback')
  assert.equal(activations, beforeObserve); assert.equal(submits, 1)
  let releaseEvent
  eventGate = new Promise(resolve => { releaseEvent = resolve })
  generationPercent = 19; await signal(); await wait(200)
  assert.equal(job.generationPercent, 19)
  generationPercent = 20; await signal()
  releaseEvent(); eventGate = undefined
  await wait(220)
  assert.equal(job.generationPercent, 20, 'change while the worker is busy is synchronized after its current request')
  for (const value of [0, 32, 47.5, 100]) {
    generationPercent = value
    const before = phases.length
    await tick(); assert.equal(job.generationPercent, value)
    await tick(); assert.equal(phases.length, before + 1, 'unchanged percentages are not re-reported')
    assert.equal(job.phase, 'generating', '100% alone does not finish or download')
  }
  generationPercent = undefined
  await tick(); assert.equal(job.generationPercent, 100, 'missing DOM percent preserves last confirmed value')
  generationPercent = 98; loseProgressResponse = true
  const beforeLost = phases.length
  await tick(); await tick()
  assert.equal(job.generationPercent, 98); assert.equal(phases.length, beforeLost + 1, 'lost response reconciles using server checkpoint')
  assert.equal(submits, 1); assert.equal(activations, beforeObserve, 'progress never focuses the provider tab or resubmits')
  generationPercent = undefined
  const previousCreation = values.canvasCreation.id
  delete values.canvasURL; delete values.canvasCreation; delete values.local
  openedTabs = 0; tabURL = 'https://www.doubao.com/chat/'
  job = { ...job, id: 'br_second', phase: 'queued', sessionUrl: undefined }
  for (let i = 0; i < 10; i++) await tick()
  assert.equal(values.canvasCreation.jobId, job.id)
  assert.notEqual(values.canvasCreation.id, previousCreation)
  assert.equal(canvasSubmits, 1, 'a later website job reuses the verified canvas')
  assert.equal(values.canvasCreation.reused, true)
  assert.equal(values.canvasURL, cache.url, 'cleared extension cache is restored from the server')
  assert.equal(cacheWrites, 1)
  assert.equal(submits, 2)
  cache = { url: 'https://www.doubao.com/chat/555666777', revision: 2 }
  job = { ...job, id: 'br_third', phase: 'queued', sessionUrl: undefined }
  for (let i = 0; i < 10; i++) await tick()
  assert.equal(values.canvasURL, cache.url, 'a newer server record supersedes an old ready selection')
  assert.equal(cacheWrites, 1, 'resync does not overwrite the newer server record')
  assert.equal(canvasSubmits, 1)
  job.phase = 'attention'; nodeFailure = true
  await tick()
  assert.equal(job.phase, 'failed', 'a moderation result ends an uncertain task instead of leaving it paused')
  assert.deepEqual(phases.slice(-2), ['accepted', 'failed'])
  assert.equal(values.local.errorStep, 'content_review')
  assert.equal(job.errorCode, 'content_review')
  const oldID = job.id, originalNode = values.local.canvasNodeId, originalURL = values.local.canvasSessionURL
  const createdBeforeRetry = nodeCreates, submittedBeforeRetry = submits, canvasesBeforeRetry = canvasSubmits
  job = { ...job, id: 'br_review_retry', retryOf: oldID, retryGenerationKey: generationKey, target: { nodeId: originalNode, canvasUrl: originalURL }, phase: 'queued', sessionUrl: undefined, errorCode: '' }
  for (let i = 0; i < 12; i++) await tick()
  assert.equal(nodeCreates, createdBeforeRetry, 'explicit retry must not create a new video node')
  assert.equal(canvasSubmits, canvasesBeforeRetry, 'explicit retry never creates another canvas')
  assert.equal(submits, submittedBeforeRetry + 1)
  assert.notEqual(job.phase, 'failed', 'the unchanged rejection is not the result of the new attempt')
  assert.equal(values.local.canvasNodeId, originalNode)
  generationKey = 'b'.repeat(64)
  await tick(); await tick()
  assert.equal(job.phase, 'failed', 'a distinct rejected generation is terminal')
  assert.equal(submits, submittedBeforeRetry + 1, 'failure never retries automatically')
  job = { ...job, retryOf: undefined, retryGenerationKey: undefined, target: undefined }
  nodeFailure = false
  job = { ...job, id: 'br_quota_failure', phase: 'queued', sessionUrl: undefined, errorCode: '' }
  for (let i = 0; i < 12; i++) await tick()
  nodeFailure = true; nodeFailureCode = 'quota_exhausted'
  const beforeQuota = submits
  await tick(); await tick()
  assert.equal(job.phase, 'failed'); assert.equal(job.errorCode, 'quota_exhausted', '明确的豆包额度报错透传给账号池')
  assert.equal(submits, beforeQuota, '额度失败不重发当前生成')
  nodeFailure = false; nodeFailureCode = 'content_review'
  job = { ...job, id: 'br_stopping', phase: 'queued' }
  await tick()
  const beforeStop = structuredClone(values.canvasCreation)
  job = null
  await tick(); await tick()
  assert.deepEqual(values.canvasCreation, beforeStop, 'stopped website tasks do not advance canvas creation')
  job = { id: 'br_pool', pool: true, attempt: 1, phase: 'queued', references: [], prompt: 'camp', params: { durationSec: 15, resolution: '720p', aspectRatio: '16:9' } }
  for (let i = 0; i < 12; i++) await tick()
  assert.equal(job.phase, 'generating')
  const poolSubmits = submits
  job = { ...job, attempt: 3, phase: 'queued', sessionUrl: undefined }
  for (let i = 0; i < 12; i++) await tick()
  assert.equal(values.local.attempt, 3)
  assert.equal(submits, poolSubmits + 1, 'a new server assignment does not reuse an old local submission intent')
  await message({ type: 'transfer-error', jobId: job.id, attempt: 1, errorCode: 'download' })
  assert.equal(job.phase, 'generating', 'late transfer errors from a previous assignment are ignored')
  assert.equal(values.local.errorCode, '')
  // A ready checkpoint must reopen the original pane, including an explicit
  // continue after a prior open timed out. No replacement node/canvas is made.
  job = { id: 'br_reopen', phase: 'preparing', references: [], prompt: 'camp', params: { durationSec: 15 } }
  values.currentJob = structuredClone(job)
  values.canvasCreation = { id: 'reopen', jobId: job.id, phase: 'ready', sessionURL: tabURL, tabId: 1, cacheRevision: cache.revision }
  values.local = { jobId: job.id, canvasNodeId: 'original-node', canvasSessionURL: tabURL, videoStep: 'references', referenceIndex: 0, targetReported: true, tabId: 1 }
  tabActive = false
  const beforeReadyCheck = activations, beforeReopenNodes = nodeCreates, beforeReopenSubmits = submits
  await tick()
  assert.equal(activations, beforeReadyCheck, 'ready revalidation during reference preparation does not steal focus')
  assert.equal(values.local.videoStep, 'prompt')
  canvasPaneOpen = false
  await tick()
  assert.equal(canvasReopens, 1)
  assert.equal(values.local.canvasNodeId, 'original-node')
  assert.equal(values.local.videoStep, 'prompt', 'closed pane is opened before any further video preparation')
  assert.equal(nodeCreates, beforeReopenNodes)
  assert.equal(submits, beforeReopenSubmits)
  job.phase = 'attention'
  values.currentJob = structuredClone(job)
  values.local.errorCode = 'page_changed'
  values.canvasCreation.errorCode = 'page_changed'
  values.canvasCreation.errorStep = 'check-existing-canvas'
  canvasPaneOpen = false
  await message({ type: 'continue' }); await wait(20)
  assert.equal(canvasReopens, 2, 'explicit continue can reopen the same pane after a failed open')
  assert.equal(canvasSubmits, canvasesBeforeRetry)
  assert.equal(submits, beforeReopenSubmits)
  // Exercise real worker transitions through persisted retries. Advancing the
  // clock simulates Chrome alarm wakes/restarts; it does not skip recovery state.
  const originalNow = Date.now
  let clockOffset = 0
  Date.now = () => originalNow() + clockOffset
  const advance = async () => { clockOffset += 10000; await tick() }
  try {
    job = { id: 'automatic-recovery', phase: 'preparing', references: [], prompt: 'camp', params: { durationSec: 15 } }
    const beforeNodes = nodeCreates, beforeSends = submits, beforeCanvases = canvasSubmits
    canvasPaneOpen = true; configureFailures = 2; loseNodeReply = true; loseCommitReply = true
    const beforePhases = phases.length
    for (let i = 0; i < 22; i++) await advance()
    assert.equal(job.phase, 'generating', 'transient editor/messaging failures automatically recover')
    assert.equal(nodeCreates, beforeNodes + 1, 'lost creation reply only recovers the original node')
    assert.equal(submits, beforeSends + 1, 'lost submission reply only observes the original node')
    assert.equal(canvasSubmits, beforeCanvases)
    assert.ok(!phases.slice(beforePhases).includes('attention'), 'temporary failures never require Continue')
    assert.equal(values.local.automaticRecovery, null)
    const boundNode = values.local.canvasNodeId, beforeOpens = canvasReopens
    canvasPaneOpen = false
    for (let i = 0; i < 4; i++) await advance()
    assert.equal(canvasReopens, beforeOpens + 1, 'generation polling restores a closed original pane')
    assert.equal(values.local.canvasNodeId, boundNode)
    assert.equal(submits, beforeSends + 1)
    assert.equal(job.phase, 'generating')

    job = { ...job, id: 'verification-required', phase: 'preparing', sessionUrl: undefined }
    configureFailures = 1; configureCode = 'verification'
    for (let i = 0; i < 12; i++) await advance()
    assert.equal(job.phase, 'attention', 'a real verification challenge requires the account owner')
    assert.equal(job.errorCode, 'verification')
    assert.equal(submits, beforeSends + 1, 'manual attention never automatically sends')
  } finally { Date.now = originalNow }
  // Production regression: stop a paused creation, then submit a NEW pool task.
  // The old canvas URL is known but the old error/timer/tab must not strand it.
  const inheritedSends = submits, inheritedNodes = nodeCreates, inheritedCanvases = canvasSubmits, inheritedPhases = phases.length
  cache = { url: '', revision: cache.revision + 1 }
  const oldCreation = { id: 'stopped-create', jobId: 'stopped-job', phase: 'selecting', selectIntent: true, sessionURL: tabURL, tabId: null,
    attempt: 1, cacheRevision: cache.revision, errorCode: 'canvas_uncertain', startedAt: Date.now() - 3600000 }
  values.canvasCreation = structuredClone(oldCreation)
  values.local = { jobId: 'stopped-job', attempt: 1, errorCode: 'page_changed', tabId: null }
  job = { id: 'pool-after-stop', pool: true, attempt: 1, phase: 'queued', references: [], prompt: 'fixture', params: { durationSec: 15 } }
  canvasPaneOpen = false
  for (let i = 0; i < 14; i++) await tick()
  assert.equal(job.phase, 'generating', 'a new pool job must recheck the old canvas instead of inheriting its pause')
  assert.equal(values.canvasCreation.sessionURL, oldCreation.sessionURL)
  assert.equal(values.canvasCreation.id, oldCreation.id)
  assert.equal(nodeCreates, inheritedNodes + 1)
  assert.equal(submits, inheritedSends + 1)
  assert.equal(canvasSubmits, inheritedCanvases)
  assert.ok(!phases.slice(inheritedPhases).includes('attention'))
  // A job already paused by an older release remains paused until explicit
  // Continue, then performs the same original-canvas check and one mock send.
  job = { ...job, id: 'pool-inherited-pause', phase: 'attention', sessionUrl: undefined, errorCode: 'uncertain' }
  values.currentJob = structuredClone(job)
  values.canvasCreation = { ...oldCreation, jobId: job.id, cacheRevision: cache.revision, recoveredCreation: true }
  values.local = { jobId: job.id, attempt: 1, errorCode: 'uncertain', tabId: null }
  await tick()
  assert.equal(job.phase, 'attention')
  assert.equal(submits, inheritedSends + 1)
  await message({ type: 'continue', jobId: job.id, attempt: 1 }); await wait(20)
  for (let i = 0; i < 14; i++) await tick()
  assert.equal(job.phase, 'generating')
  assert.equal(submits, inheritedSends + 2)
  assert.equal(canvasSubmits, inheritedCanvases)
  // Missing original identity stays blocked, without falsely reporting an
  // unknown VIDEO submission for a failure before video preparation.
  job = { ...job, id: 'pool-unidentified', phase: 'queued', sessionUrl: undefined, errorCode: '' }
  values.canvasCreation = { ...oldCreation, sessionURL: '', tabId: null }
  values.local = { jobId: 'stopped-job', attempt: 1 }
  await tick()
  assert.equal(job.phase, 'attention')
  assert.equal(job.errorCode, 'page_changed')
  assert.equal(submits, inheritedSends + 2)
  assert.equal(canvasSubmits, inheritedCanvases)
  // 空白失效缓存由 MAIN 只读核验确认，清空旧缓存后复用侧栏画布；
  // 覆盖实际 worker 的消息衔接、缓存 revision 和单次模拟提交。
  const recoveredURL = 'https://www.doubao.com/chat/777777'
  missingURL = 'https://www.doubao.com/chat/38452514383369474'
  sidebarURLs = [missingURL, recoveredURL]
  const oldWrites = cacheWrites, oldSends = submits, oldNodes = nodeCreates, oldCanvases = canvasSubmits
  cache = { url: missingURL, revision: cache.revision + 1 }
  values.canvasCreation = null; values.local = null; tabURL = 'https://www.doubao.com/chat/'
  job = { id: 'personal-stale-cache', phase: 'queued', references: [], prompt: 'fixture', params: { durationSec: 15 } }
  values.canvasCreation = { id: 'confirmed-created-canvas', jobId: job.id, phase: 'ready', sessionURL: missingURL, selectIntent: true, submitIntent: true, completedAt: 100, cacheRevision: cache.revision }
  for (let i = 0; i < 28; i++) await tick()
  assert.equal(job.phase, 'generating', JSON.stringify({ local: values.local, canvas: values.canvasCreation, cache, connectionError: values.connectionError }))
  assert.equal(sessionChecks, 1)
  assert.equal(cache.url, recoveredURL)
  assert.equal(cacheWrites, oldWrites + 2, 'clear the invalid URL and save only the verified replacement')
  assert.equal(values.canvasCreation.sessionURL, recoveredURL)
  assert.equal(canvasSubmits, oldCanvases, 'no replacement canvas creation')
  assert.equal(nodeCreates, oldNodes + 1)
  assert.equal(submits, oldSends + 1, 'one mock video submission after checking the real candidate')
  // 网站号池已经暂停的原任务显式继续，保留任务/派发身份，核验后只提交一次。
  const poolSends = submits, poolNodes = nodeCreates, poolCanvases = canvasSubmits, poolChecks = sessionChecks
  sessionReason = 'session_unreadable'; sessionWaits = 1
  cache = { url: missingURL, revision: cache.revision + 1 }
  job = { id: 'pool-chain-rejected', pool: true, attempt: 1, phase: 'attention', errorCode: 'page_changed', references: [], prompt: 'fixture', params: { durationSec: 15 } }
  values.canvasCreation = { id: 'pool-original-preparation', jobId: job.id, phase: 'checking', attempt: 1, cacheRevision: cache.revision, preferredURL: missingURL, candidates: [missingURL], checkedURLs: [], errorCode: 'page_changed', errorStep: 'check-existing-canvas' }
  values.local = { jobId: job.id, attempt: 1, errorCode: 'page_changed', errorStep: 'check-canvas' }
  await tick()
  assert.equal(sessionChecks, poolChecks, '升级或轮询不会自动恢复暂停任务')
  assert.equal((await message({ type: 'continue', jobId: job.id, attempt: 1 })).ok, true)
  for (let i = 0; i < 32; i++) await tick()
  assert.equal(job.phase, 'generating', JSON.stringify({ local: values.local, canvas: values.canvasCreation, connectionError: values.connectionError, sessionChecks, cache }))
  assert.equal(job.id, 'pool-chain-rejected'); assert.equal(job.attempt, 1)
  assert.equal(values.canvasCreation.id, 'pool-original-preparation')
  assert.equal(cache.url, recoveredURL)
  assert.equal(canvasSubmits, poolCanvases)
  assert.equal(nodeCreates, poolNodes + 1); assert.equal(submits, poolSends + 1)
  // 成片下载与其他节点的发送并行；完成后转交下载槽不会抹掉前一项回执。
  const batchDownloads = downloads, batchSends = submits
  transferState = null; nodeFailure = false; downloadAllowed = true
  const first = { id: 'batch-download-one', phase: 'accepted', submissionStarted: true, sessionUrl: recoveredURL, references: [], params: { durationSec: 15 }, batch: { id: 'download-batch', command: 'wait' } }
  const second = { ...first, id: 'batch-download-two' }
  const sending = { ...first, id: 'batch-send-three', phase: 'preparing', submissionStarted: false, sessionUrl: undefined, prompt: 'fixture', batch: { ...first.batch, command: 'submit' } }
  for (const j of [first, second, sending]) batchJobs.set(j.id, j)
  values.currentJob = first; values.local = { jobId: first.id, intent: true, sessionURL: recoveredURL, tabId: 1 }; values.batchCheckpoints = {}
  job = first; await tick(); assert.equal(downloads, batchDownloads + 1)
  job = second
  values.batchCheckpoints[`${second.id}:0`] = { batchId: first.batch.id, local: { jobId: second.id, intent: true, sessionURL: recoveredURL, tabId: 1 } }
  await tick(); assert.equal(downloads, batchDownloads + 1); assert.equal(job.phase, 'accepted')
  values.batchCheckpoints[`${sending.id}:0`] = { batchId: first.batch.id, local: { jobId: sending.id, tabId: 1, canvasNodeId: 'send-node', canvasSessionURL: recoveredURL, videoStep: 'submit', nameVerified: true, targetReported: true } }
  job = sending
  for (let i = 0; i < 20; i++) await tick()
  assert.equal(submits, batchSends + 1, '下载未结束也能发送下一个已核对节点')
  assert.equal(downloads, batchDownloads + 1)
  transferState.state = 'done'
  job = second; await tick(); assert.equal(downloads, batchDownloads + 2)
  assert.equal(values.batchCheckpoints[`${first.id}:0`].local.transfer.state, 'done')
  job = first; await tick(); assert.equal(values.local.returned, true); assert.equal(values.local.errorCode, '')
  job = null
  await tick()
  // A message originating in a provider tab cannot change site credentials.
  assert.equal(listener({ type: 'pair' }, { id: 'fixture', url: 'https://www.doubao.com/chat/session' }, () => assert.fail('untrusted sender')), false)
})

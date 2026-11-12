// Browser plugin not available. Chromium MAIN-world protocol test, all requests
// fulfilled by isolated fixtures; never reaches the real generation service.
import test from 'node:test'
import assert from 'node:assert/strict'
import core from './core.js'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'

test('real Chromium serializes the page bridge, submits once and restores read-only', async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    const calls = [], snapshots = []
    let node, cp = {}
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url())
      assert.equal(url.origin, 'https://www.doubao.com', 'fixture blocks every other origin')
      if (url.pathname === '/chat/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Canvas protocol isolated fixture</title><p>Offline MAIN transport fixture</p><script src="/samantha/env?aid=fixture&device_id=fixture"></script>' })
      if (url.pathname === '/samantha/env') return route.fulfill({ contentType: 'text/javascript', body: 'window.fixtureReady=true' })
      if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
      const body = request.postDataJSON(); calls.push({ path: url.pathname, body })
      assert.equal(request.headers().authorization, undefined)
      assert.equal(request.headers()['x-tt-passport-csrf-token'], 'fixture-csrf')
      const reply = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data }) })
      if (url.pathname.endsWith('doc/create')) return reply({ conversation_id: 'fixture-conversation', snapshot: { canvas_workspace_id: 'fixture-workspace' } })
      if (url.pathname.endsWith('doc/get')) return reply({ snapshot: { canvas_workspace_id: 'fixture-workspace', version: '7', doc: { items: node ? { [node.id]: node } : {} } }, idgen_session: 'Abc1234567' })
      if (url.pathname.endsWith('doc/actions')) { node = body.req.actions[0].target_item; return reply({ is_success: true, results: [{ result_item: node, result_code: 0 }] }) }
      if (url.pathname.endsWith('tool/exec')) {
        assert.equal(cp.stage, 'exec_intent')
        node.asset = { status: 2, gen_task_info: { extras: { canvas_id: 'fixture-canvas', canvas_sub_id: 'fixture-sub' } }, video_info: { video_model: { video_list: { main: { main_url: Buffer.from('https://media.doubaocdn.com/fixture.mp4?lr=unwatermarked').toString('base64') } } } } }
        return reply({ canvas_workspace_id: 'fixture-workspace', binding_item: node, task_snapshot: { request_id: body.req.execute_request.request_id } })
      }
      assert.fail('unexpected fixture request ' + url.pathname)
    })
    await context.addCookies([{ name: 'passport_csrf_token', value: 'fixture-csrf', domain: 'www.doubao.com', path: '/', secure: true }])
    await page.goto('https://www.doubao.com/chat/')
    const job = { id: 'cv_real-chromium-fixture', attempt: 1, prompt: 'isolated protocol test', params: { durationSec: 5, aspectRatio: '16:9' } }
    const call = async (action, input = {}) => {
      // Reconstruct only our known function in this isolated fixture. Production
      // uses executeScript/executeJavaScript, with no general evaluation bridge.
      return page.evaluate(({ source, action: operation, input: data }) => {
        const fn = (0, eval)('(' + source + ')')
        return fn(operation, data)
      }, { source: core.pageRequest.toString(), action, input: { id: job.id, attempt: job.attempt, envelope: true, ...input } })
    }
    assert.equal((await call('init')).ok, true)
    const run = checkpoint => core.runJob({ job, checkpoint, authorizeWrite: async () => true, request: async (path, body) => {
      const envelope = await call('request', { path, body })
      if (!envelope.ok) throw Object.assign(Error(envelope.reason), envelope)
      return envelope.value
    }, persist: async value => { cp = structuredClone(value); snapshots.push(cp) }, guard: async () => {} })
    const first = await run({})
    assert.equal(first.mediaUrl, 'https://media.doubaocdn.com/fixture.mp4?lr=unwatermarked')
    assert.equal(calls.filter(c => c.path.endsWith('tool/exec')).length, 1)
    const before = calls.length
    assert.equal((await run(structuredClone(cp))).mediaUrl, first.mediaUrl)
    assert.ok(calls.slice(before).every(c => c.path.endsWith('doc/get')))
    assert.ok(snapshots.every(v => !JSON.stringify(v).includes('unwatermarked')))
    await context.close()
  } finally { await browser.close() }
})

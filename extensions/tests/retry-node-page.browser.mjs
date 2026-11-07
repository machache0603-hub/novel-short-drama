// Native draft bridge regression: no provider network or generation quota.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const script = (await readFile(new URL('../doubao-browser/retry-node-page.js', import.meta.url), 'utf8')).replace('export async function', 'async function')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
await page.route('https://www.doubao.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<div role="application" aria-label="无限画布"><div class="react-flow__node" data-id="rejected"><div data-canvas-open-resource-id="video:rejected" data-canvas-generation-state="pending" data-canvas-generation-version="5"><span role="status" aria-label="审核不通过">review rejected</span></div></div><div class="react-flow__node" data-id="other"><video src="other.mp4"></video></div></div>` }))
try {
  await page.goto('https://www.doubao.com/chat/123')
  await page.addScriptTag({ content: script })
  await page.evaluate(() => {
    const resource = document.querySelector('[data-canvas-open-resource-id]')
    window.saved = 0; window.captured = 0; window.restored = 0; window.attachmentWrites = 0
    const owner = { write(values) { if (values.length) throw Error('unexpected attachments'); attachmentWrites++ } }
    const drafts = {
      get: () => window.draft, save: (id, value) => { if (id !== 'rejected') throw Error('wrong node'); window.draft = value; saved++ },
      getSubmission: () => window.submission, captureSubmission: () => { window.submission = { draft: window.draft }; captured++ },
      restoreSubmission: () => { restored++; return true }, getAttachmentSnapshotOwner: () => owner,
    }
    window.props = {
      node: { canEdit: true, data: { entityId: 'rejected', entity: { asset: { id: 'task:original', generationTask: { creationTaskId: '0', extras: { canvas_id: '1', canvas_sub_id: '2' } } } } } },
      controller: { generator: true, phase: 'idle', submitInFlight: false }, services: { drafts },
    }
    resource.__reactFiber$fixture = { memoizedProps: props }
  })
  const base = { nodeId: 'rejected', canvasURL: page.url() }
  const call = (command, payload) => page.evaluate(({ command, payload }) => videoRetryPage(command, payload), { command, payload })
  const receipt = await call('inspect', base)
  assert.equal(receipt.ok, true, JSON.stringify(receipt)); assert.equal(receipt.rejected, true); assert.match(receipt.generationKey, /^[a-f0-9]{64}$/)
  const payload = { ...base, job: { id: 'br_retry', retryOf: 'br_original', retryGenerationKey: receipt.generationKey, target: { nodeId: 'rejected', canvasUrl: base.canvasURL } } }
  assert.equal((await call('restore', payload)).ok, true)
  assert.equal((await call('restore', payload)).ok, true)
  assert.deepEqual(await page.evaluate(() => [saved, captured, restored, attachmentWrites]), [1, 1, 1, 1], 'lost reply does not reset a prepared draft twice')
  await page.evaluate(() => { document.querySelector('[data-canvas-open-resource-id]').dataset.canvasGenerationVersion = '6' })
  assert.equal((await call('inspect', base)).generationKey, receipt.generationKey, 'moving/resizing a node is not a new generation')
  assert.equal((await call('verify', payload)).ok, true)
  assert.equal((await call('restore', { ...payload, nodeId: 'other' })).ok, false)
  await page.evaluate(() => { props.node.data.entity.asset.id = 'task:new-generation' })
  assert.notEqual((await call('inspect', base)).generationKey, receipt.generationKey)
  assert.equal((await call('verify', payload)).code, 'uncertain', 'manual generation blocks the old retry')
  assert.equal((await call('restore', { ...payload, job: { ...payload.job, id: 'another-retry' } })).code, 'uncertain')
  assert.equal(await page.locator('.react-flow__node').count(), 2)
  assert.equal(await page.evaluate(() => restored), 1)
  console.log('PASS: native retry draft recovery, receipt identity, single restore, changed-node isolation; no generation submitted')
} finally { await browser.close() }

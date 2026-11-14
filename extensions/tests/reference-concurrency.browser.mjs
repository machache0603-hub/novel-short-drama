// 真实隔离 Chrome 运行共用流水线；网络、授权、直传和原生绑定均为夹具，不访问生产。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const origin = 'https://reference-fixture.test'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let unexpected = 0
try {
  const page = await browser.newPage()
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) { unexpected++; return route.abort() }
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><main></main>' })
    if (!/^\/[a-z-]+\.js$/.test(url.pathname)) { unexpected++; return route.abort() }
    return route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL('../doubao-browser' + url.pathname, import.meta.url), 'utf8') })
  })
  await page.goto(origin)
  const results = await page.evaluate(async () => {
    const { advanceBatchReferences } = await import('/reference-batch.js')
    const { preparationScopes } = await import('/preparation-window.js')
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const out = []
    for (const channel of ['DB1', 'DB2']) for (const batch of [false, true]) {
      const refs = Array.from({ length: 9 }, (_, i) => ({ assetId: 'asset-' + i, sha256: String(i + 1).repeat(64), name: '同名.png' }))
      const jobs = Array.from({ length: batch ? 2 : 1 }, (_, i) => ({ id: channel + '-' + i, attempt: 1, phase: 'preparing', deviceId: 'fixture', workflowId: 'wf', referenceMode: 'canvas-v1', references: i ? [...refs].reverse() : refs, ...(batch ? { batch: { id: channel + '-batch', order: i, command: 'prepare' } } : {}) }))
      const config = { token: 'isolated', origin: location.origin }
      const state = { config, currentJob: jobs[0], local: { jobId: jobs[0].id, attempt: 1, referenceIndex: 0, nativeReferences: [], canvasSessionURL: 'https://www.doubao.com/chat/fixture', canvasNodeId: jobs[0].id } }
      const storage = { get: async keys => Object.fromEntries(keys.map(key => [key, structuredClone(state[key])])), set: async values => { await wait(1); Object.assign(state, structuredClone(values)) } }
      const scopes = batch ? preparationScopes(storage, config, jobs) : null
      const locals = new Map(jobs.map(j => [j.id, { ...structuredClone(state.local), jobId: j.id, canvasNodeId: j.id }]))
      if (scopes) for (const job of jobs) { await scopes.scope(job).init(); await scopes.scope(job).save(locals.get(job.id)) }
      const uploads = new Map(), images = new Map(), bindings = new Map(jobs.map(j => [j.id, []])), timings = []
      let active = 0, peak = 0, pageActive = 0
      const started = performance.now()
      const advance = async job => {
        const own = scopes?.scope(job), initial = own ? (await own.read()).local : locals.get(job.id)
        const io = {
          confirmActive: async () => {}, progress: async () => {},
          save: async value => { if (own) await own.save(value); else locals.set(job.id, structuredClone(value)) },
          observeTiming: async value => timings.push(value),
          ...(scopes ? { claimReference: async (index, local) => !(await scopes.claimReference(job, local, index)) } : {}),
          api: async (path, body, method) => {
            const assetId = path.split('/references/')[1].split('/')[0], ref = refs.find(r => r.assetId === assetId)
            if (path.endsWith('/metadata')) return { ...ref, size: 4096, mime: 'image/png', width: 32, height: 32 }
            if (method === 'PUT') {
              if (uploads.has(assetId)) throw Error('重复上传')
              uploads.set(assetId, { phase: 'uploading', id: body.id, sha256: ref.sha256 }); peak = Math.max(peak, ++active)
              setTimeout(() => { uploads.get(assetId).phase = 'uploaded'; active-- }, 300 + Number(assetId.slice(6)) * 20)
            }
            return structuredClone(uploads.get(assetId) || { phase: 'none', id: 'ticket-' + assetId, sha256: ref.sha256 })
          },
          page: async (command, payload) => {
            if (++pageActive !== 1) throw Error('页面命令未串行')
            await wait(1); pageActive--
            return { ok: true, ticket: { id: 'ticket-' + payload.meta.assetId, sha256: payload.meta.sha256 }, resource: { uri: 'uri-' + payload.meta.assetId } }
          },
          native: async (command, payload) => {
            const ref = job.references[payload.index], key = ref.assetId + ':' + ref.sha256
            if (command === 'find-image') return { ok: true, binding: images.get(key) }
            if (command === 'plan-image') return { ok: true, plan: { uri: payload.resource.uri } }
            if (command === 'bind-image') { const binding = { assetId: ref.assetId, sha256: ref.sha256, itemId: 'image-' + ref.assetId }; images.set(key, binding); return { ok: true, binding } }
            throw Error('未知原生命令')
          },
          checkReference: async (index, local) => {
            if (local.nativeReferences.length !== index + 1 || local.nativeReferences[index].assetId !== job.references[index].assetId) throw Error('绑定乱序')
            bindings.get(job.id).push(local.nativeReferences[index].assetId)
          }, release: async () => {},
        }
        await advanceBatchReferences(job, initial, io)
      }
      // 批次页面选择由既有准备窗口全局串行；本夹具没有页面选择，仅测试引用命令。
      for (let round = 0; round < 250; round++) {
        for (const job of jobs) await advance(job)
        const done = await Promise.all(jobs.map(async job => (scopes ? (await scopes.scope(job).read()).local : locals.get(job.id)).referenceIndex === 9))
        if (done.every(Boolean)) break
        await wait(10)
      }
      for (const job of jobs) {
        assertBrowser(bindings.get(job.id).length === 9, '缺少绑定')
        assertBrowser(JSON.stringify(bindings.get(job.id)) === JSON.stringify(job.references.map(r => r.assetId)), '同名图归属或顺序错误')
        const row = document.createElement('div'); row.textContent = channel + (batch ? ' 批次共享' : ' 普通任务') + '：' + bindings.get(job.id).join(' → '); document.querySelector('main').append(row)
      }
      assertBrowser(uploads.size === 9 && peak === 9, '未全部并发或共享上传重复')
      assertBrowser(timings.some(t => Number.isSafeInteger(t.authorizationMs)), '缺少授权耗时')
      out.push({ channel, batch, references: 9, tasks: jobs.length, uploads: uploads.size, peak, durationMs: Math.round(performance.now() - started), ordered: true })
    }
    function assertBrowser(value, reason) { if (!value) throw Error(reason) }
    return out
  })
  assert.equal(unexpected, 0)
  assert.equal(results.length, 4)
  console.log(JSON.stringify({ passed: 4, results, productionRequests: 0 }))
} finally { await browser.close() }

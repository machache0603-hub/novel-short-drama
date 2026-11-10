// Isolated Playwright fixture using controls observed in the real Work canvas.
// The live Chrome session is tested separately; this fixture consumes no quota.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
const script = await readFile(new URL('../doubao-browser/video-node-adapter.js', import.meta.url), 'utf8')
await page.route('https://www.doubao.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8">
<style>button,[role=menuitem],[role=slider]{display:block;min-height:24px}[role=menu]{position:fixed;right:0;top:0;background:white;padding:8px;z-index:100}[contenteditable]{min-height:30px}img{width:20px;height:20px}</style>
<div id="input-engine-container"><div contenteditable="true" id="chat">用户原有工作对话草稿</div><button id="outer-send">发送</button></div>
<div role="application" aria-label="无限画布"><div class="react-flow__node" data-id="old"><video src="https://media.example/old.mp4"></video></div><div data-canvas-bottom-toolbar><button aria-label="视频生成">视频生成</button></div></div>
<script>
window.listeners=[];window.chrome={runtime:{id:'test',onMessage:{addListener(fn){listeners.push(fn)},removeListener(fn){listeners=listeners.filter(x=>x!==fn)}}}};window.submits=0;window.creates=0;window.uploads=0;window.chatSubmits=0;
document.querySelector('#outer-send').onclick=()=>chatSubmits++;
const app=document.querySelector('[role=application]');
function menu(button,html){document.querySelector('[role=menu]')?.remove();const m=document.createElement('div');m.role='menu';m.setAttribute('aria-labelledby',button.id);m.innerHTML=html;document.body.append(m);m.onkeydown=e=>{if(e.key==='Escape')m.remove()};return m}
document.querySelector('[aria-label="视频生成"]').onclick=()=>{
creates++;const id='owned-'+creates;const n=document.createElement('div');n.className='react-flow__node';n.dataset.id=id;n.innerHTML='<div data-canvas-open-resource-id="video:'+id+'" data-canvas-generation-state="pending"></div>';app.append(n);
document.querySelector('[data-canvas-generation-composer]')?.remove();const c=document.createElement('div');c.dataset.canvasGenerationComposer='video';c.dataset.canvasGenerationItemId=id;
c.innerHTML='<div id="input-engine-container"><div contenteditable="true"></div><div class="cards"></div><button id="model" data-input-engine-actionbar-control-key="video-model">模型\\nSeedance 2.0 Mini</button><button id="params" data-creation-params-panel-id="params">自动 · 10s</button><div id="upload" data-slot="dropdown-menu-trigger"><button data-testid="upload_file_button">上传</button></div><button data-testid="chat_input_send_button">生成</button></div>';
app.append(c);let ratio='自动',duration=10;
const model=c.querySelector('#model');model.onclick=()=>{const m=menu(model,'<div role="menuitem"><span>Seedance 2.0</span><span>升级</span></div><div role="menuitem"><span>Seedance 2.0 Fast</span></div>');for(const item of m.children)item.onclick=()=>{const name=item.querySelector('span').textContent;if(name==='Seedance 2.0'){const dialog=document.createElement('div');dialog.dataset.testid='settings_modal';dialog.innerHTML='<iframe src="https://www.doubao.com/member/subscription"></iframe>';document.body.append(dialog)}else model.innerText='模型\\n'+name;m.remove()}};
const params=c.querySelector('#params');params.onclick=()=>{const m=menu(params,'<section>比例<button>16:9</button><button>9:16</button><button>1:1</button></section><section>时长 <span role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="11" aria-valuenow="'+(duration-4)+'"></span>4s 15s</section>');for(const b of m.querySelectorAll('button'))b.onclick=()=>{ratio=b.innerText;params.innerText=ratio+' · '+duration+'s'};const slider=m.querySelector('[role=slider]');slider.onkeydown=e=>{if(e.key==='Home')duration=4;if(e.key==='ArrowRight')duration++;slider.setAttribute('aria-valuenow',duration-4);params.innerText=ratio+' · '+duration+'s'}};
const upload=c.querySelector('#upload');upload.onclick=()=>{const m=menu(upload,'<div role="menuitem">上传文件</div>');m.firstChild.onclick=e=>{e.stopPropagation();m.remove();const input=document.createElement('input');input.type='file';input.accept='.png,.jpg';input.hidden=true;document.body.append(input);input.onchange=()=>{uploads++;const card=document.createElement('div');card.dataset.testid='attachment-image-card';const im=document.createElement('img');im.alt=input.files[0].name;im.src=URL.createObjectURL(input.files[0]);card.append(im);c.querySelector('.cards').append(card)}}};
c.querySelector('[data-testid=chat_input_send_button]').onclick=()=>{submits++;n.firstChild.dataset.canvasGenerationState='generating'};
};
</script>` }))
const job = { id: 'test-job', model: 'seedance-2.0-fast', prompt: '参考图1：林壮\n\n镜头 1：保留换行 & < >', params: { aspectRatio: '16:9', durationSec: 15, resolution: '720p' }, references: [{ mime: 'image/png', assetId: 'one' }] }
let payload = { job, canvasURL: 'https://www.doubao.com/chat/12345' }
const call = (command, extra = {}) => page.evaluate(({ command, payload }) => new Promise(resolve => {
  const handler = window.listeners.at(-1);handler({ channel: 'mojian-video-node-v1', command, payload }, { id: 'test' }, resolve)
}), { command, payload: { ...payload, ...extra } })
try {
  await page.goto(payload.canvasURL); await page.addScriptTag({ content: script })
  // Windows occlusion may report hidden despite available controls. Readiness
  // must follow the editor itself, not block forever on document visibility.
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }))
  // The real Work canvas exposes a node before its input engine hydrates.
  // Creation must checkpoint that node without waiting for visible controls.
  await page.addStyleTag({ content: '[data-canvas-generation-composer] [contenteditable] { visibility: hidden }' })
  const created = await call('create-node'); assert.equal(created.ok, true, JSON.stringify(created)); payload.nodeId = created.nodeId
  assert.equal(await page.locator('[data-canvas-generation-composer] [contenteditable]').isVisible(), false)
  assert.equal((await call('recover-node')).nodeId, payload.nodeId)
  assert.equal((await call('create-node')).code, 'uncertain')
  assert.equal(await page.evaluate(() => creates), 1)
  await page.evaluate(() => { setTimeout(() => document.querySelector('[data-canvas-generation-composer] [contenteditable]').style.visibility = 'visible', 500) })
  const configured = await call('configure'); assert.equal(configured.ok, true, JSON.stringify(configured))
  assert.equal(await page.locator('#params').innerText(), '16:9 · 15s')
  const file = { mime: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=' }
  const bytes = Buffer.concat([Buffer.from(file.base64, 'base64'), Buffer.alloc(19573215 - Buffer.from(file.base64, 'base64').length)])
  const stagedFile = { mime: file.mime, key: 'test-job|one', size: bytes.length, staged: true }
  assert.equal((await call('stage-reference', { index: 0, file: stagedFile })).offset, 0)
  assert.equal((await call('append-reference', { index: 0, file: stagedFile, chunk: { offset: 1, bytes: 1, base64: 'AA==' } })).code, 'reference_transfer')
  for (let offset = 0; offset < bytes.length; offset += 512 * 1024) {
    const data = bytes.subarray(offset, offset + 512 * 1024), chunk = { offset, bytes: data.length, base64: data.toString('base64') }
    assert.equal((await call('append-reference', { index: 0, file: stagedFile, chunk })).offset, offset + data.length)
    if (!offset) {
      assert.equal((await call('append-reference', { index: 0, file: stagedFile, chunk })).offset, data.length, 'duplicate chunk is idempotent')
      await page.addScriptTag({ content: script })
      assert.equal((await call('stage-reference', { index: 0, file: stagedFile })).offset, data.length, 'adapter reinjection retains chunk progress')
    }
  }
  const uploaded = await call('upload-reference', { index: 0, file: stagedFile }); assert.equal(uploaded.ok, true, JSON.stringify(uploaded))
  assert.equal((await call('check-reference', { index: 0 })).ok, true)
  assert.equal(await page.evaluate(() => uploads), 1)
  const prepared = await call('prepare-prompt'); assert.equal(prepared.ok, true, JSON.stringify({ ...prepared, editor: await page.locator('[data-canvas-generation-composer] [contenteditable]').evaluate(e => ({ text: e.innerText, html: e.innerHTML })) }))
  assert.equal((await call('verify')).ok, true, 'logical blank lines preserved despite Chromium innerText paragraph spacing')
  await page.locator('[data-canvas-generation-composer] [data-testid=chat_input_send_button]').evaluate(el => { el.disabled = true })
  await page.evaluate(() => { const el = document.createElement('div'); el.id = 'quota-alert'; el.role = 'alert'; el.textContent = '今日次数已用完'; document.body.append(el) })
  assert.equal((await call('verify')).code, 'parameters', 'unrelated quota text cannot trigger account rotation')
  await page.evaluate(() => document.querySelector('[data-canvas-generation-composer]').append(document.querySelector('#quota-alert')))
  assert.equal((await call('verify')).code, 'quota_exhausted', 'only a disabled send button with this composer alert reports quota')
  await page.locator('#quota-alert').evaluate(el => el.remove())
  await page.locator('[data-canvas-generation-composer] [data-testid=chat_input_send_button]').evaluate(el => { el.disabled = false })
  assert.match(await page.locator('[data-canvas-generation-composer] [contenteditable]').innerHTML(), /林壮<div><br><\/div><div>镜头/)
  assert.equal(await page.locator('#chat').innerText(), '用户原有工作对话草稿')
  assert.equal((await call('observe')).accepted, false, 'old video is excluded')
  await page.evaluate(() => {
    const b = document.querySelector('[data-canvas-generation-composer] [data-testid=chat_input_send_button]'), r = b.getBoundingClientRect()
    const cover = document.createElement('div'); cover.id = 'footer-cover'
    Object.assign(cover.style, { position: 'fixed', zIndex: '200', background: '#ccc', left: r.x + r.width * .12 + 'px', top: r.y + 'px', width: r.width * .88 + 'px', height: r.height + 'px' })
    document.body.append(cover)
    cover.onclick = () => { throw Error('must not click covering toolbar') }
  })
  assert.equal((await call('commit')).ok, true)
  await page.locator('#footer-cover').evaluate(e => e.remove())
  assert.equal((await call('commit')).ok, false)
  const observed = await call('observe'); assert.equal(observed.accepted, true); assert.equal(observed.generating, true); assert.equal(observed.videoURL, '')
  await page.evaluate(id => { const n = document.querySelector('[data-id="'+id+'"]'); n.firstChild.dataset.canvasGenerationState = 'pending'; n.insertAdjacentHTML('beforeend', '<div data-canvas-loading-transition="loading"><div role="status" aria-label="正在生成视频">30%</div></div>') }, payload.nodeId)
  assert.equal((await call('observe')).generating, true, 'real pending resource with loading overlay is active generation')
  assert.equal((await call('observe')).generationPercent, 30)
  const status = page.locator(`[data-id="${payload.nodeId}"] [data-canvas-loading-transition] [role=status]`)
  for (const value of [0, 1, 47.5, 99, 100]) {
    await status.evaluate((el, value) => { el.innerHTML = `<span>正在生成视频</span><span>${value}％</span>` }, value)
    const progress = await call('observe')
    assert.equal(progress.generationPercent, value); assert.equal(progress.videoURL, '')
  }
  await page.locator('#chat').fill('用户提示词含 85%：不要读取这里')
  await page.locator('[data-id=old]').evaluate(el => el.insertAdjacentHTML('beforeend','<div data-canvas-loading-transition="loading"><div role="status" aria-label="正在生成视频">88%</div></div>'))
  for (const text of ['生成中', '101%', '-1%', 'NaN%', '1e2%', '20% / 30%']) {
    await status.evaluate((el, text) => { el.textContent = text }, text)
    assert.equal((await call('observe')).generationPercent, undefined, `no percent guess from ${text}`)
  }
  await status.evaluate(el => { el.innerHTML = '<span hidden>99%</span><span>42%</span><div role="progressbar" aria-valuenow="42" aria-valuemin="0" aria-valuemax="100"></div>' })
  assert.equal((await call('observe')).generationPercent, 42, 'hidden and unrelated node percentages are ignored')
  await status.evaluate(el => { el.innerHTML = '<progress max="100" value="61"></progress>' })
  assert.equal((await call('observe')).generationPercent, 61, 'explicit semantic progress is supported')
  await status.evaluate(el => { el.innerHTML = '<progress max="100"></progress>' })
  assert.equal((await call('observe')).generationPercent, undefined, 'indeterminate progress is not zero')
  await status.evaluate(el => { el.textContent = '30%'; el.setAttribute('aria-label','排队等待生成') })
  assert.equal((await call('observe')).generationPercent, undefined, 'queue numbers are not generation progress')
  await status.evaluate(el => { el.setAttribute('aria-label','正在生成视频') })
  await page.evaluate(() => {
    window.progressSignals = []
    chrome.runtime.sendMessage = async message => { progressSignals.push(message); return message.watchKey === 'stop-key' ? { stop:true } : { accepted:true } }
  })
  assert.equal((await call('watch-progress', { watchKey:'progress-key' })).ok, true)
  await status.evaluate(el => { el.textContent='41%' })
  await page.waitForFunction(() => progressSignals.length === 1)
  assert.deepEqual(await page.evaluate(() => progressSignals[0]), {type:'video-node-changed',jobId:job.id,nodeId:payload.nodeId,watchKey:'progress-key'})
  await page.locator('#chat').fill('99% unrelated draft')
  await page.locator('[data-id=old] [role=status]').evaluate(el => { el.textContent='92%' })
  await status.evaluate(el => { el.innerHTML='<span>41%</span>' })
  await page.waitForTimeout(350)
  assert.equal(await page.evaluate(() => progressSignals.length),1,'duplicate percentages and other nodes do not send events')
  await page.evaluate(id => {
    const old=document.querySelector('[data-id="'+id+'"]'), next=old.cloneNode(true)
    next.querySelector('[role=status]').textContent='42%';old.replaceWith(next)
  },payload.nodeId)
  await page.waitForFunction(() => progressSignals.length === 2)
  await page.addScriptTag({content:script})
  await status.evaluate(el => { el.textContent='43%' })
  await page.waitForFunction(() => progressSignals.length === 3)
  assert.equal((await call('unwatch-progress',{watchKey:'progress-key'})).ok,true)
  await status.evaluate(el => { el.textContent='44%' });await page.waitForTimeout(350)
  assert.equal(await page.evaluate(() => progressSignals.length),3,'stopped observer is disposed')
  await call('watch-progress',{watchKey:'stop-key'})
  await status.evaluate(el => { el.textContent='45%' });await page.waitForFunction(() => progressSignals.length === 4)
  await status.evaluate(el => { el.textContent='46%' });await page.waitForTimeout(350)
  assert.equal(await page.evaluate(() => progressSignals.length),4,'worker stop reply prevents further notifications')
  assert.equal(await page.evaluate(() => submits),1,'observation never clicks generate')
  await page.evaluate(id => { const v = document.createElement('video'); v.src = 'https://media.example/new.mp4'; document.querySelector('[data-id="'+id+'"]').append(v) }, payload.nodeId)
  assert.equal((await call('observe')).videoURL, 'https://media.example/new.mp4')
  assert.equal((await call('observe')).generationPercent, undefined, 'stale overlay does not override a finished video')
  assert.equal(await page.evaluate(() => submits), 1); assert.equal(await page.evaluate(() => chatSubmits), 0)
  assert.equal((await call('observe', { canvasURL: 'https://www.doubao.com/chat/222' })).ok, false)
  assert.equal((await call('observe', { nodeId: 'missing' })).ok, false)
  await page.evaluate(id => { const n = document.querySelector('[data-id="'+id+'"]'); n.querySelector('video').remove(); n.querySelector('[data-canvas-loading-transition]').remove(); n.insertAdjacentHTML('beforeend', '<div role="status" aria-label="审核不通过">审核不通过<button>重新编辑</button></div>') }, payload.nodeId)
  const rejected = await call('observe'); assert.equal(rejected.failed, true); assert.equal(rejected.failureReason, 'content_review'); assert.equal(rejected.videoURL, '')
  await page.evaluate(id => {
    const n = document.querySelector(`.react-flow__node[data-id="${id}"]`)
    n.querySelectorAll('[role="status"],[role="alert"]').forEach(el => el.remove())
    n.querySelector('[data-canvas-open-resource-id]').dataset.canvasGenerationState = 'failed'
    n.insertAdjacentHTML('beforeend', '<div contenteditable="true"><span role="alert">今日额度已用完</span></div>')
    document.querySelector('[data-id="old"]').insertAdjacentHTML('beforeend', '<div role="alert">今日额度已用完</div>')
  }, payload.nodeId)
  assert.equal((await call('observe')).failureReason, '', '正文和其他节点不能标记额度用完')
  for (const text of ['今日生成次数已达上限', '额度已耗尽', '今日视频生成额度不足']) {
    await page.evaluate(({ id, text }) => {
      const n = document.querySelector(`.react-flow__node[data-id="${id}"]`)
      n.querySelector('#quota-result')?.remove()
      const error = document.createElement('div'); error.id = 'quota-result'; error.role = 'status'; error.setAttribute('aria-label', text); n.append(error)
    }, { id: payload.nodeId, text })
    const quota = await call('observe'); assert.equal(quota.failed, true); assert.equal(quota.failureReason, 'quota_exhausted')
  }
  await page.locator('#quota-result').evaluate(el => { el.style.display = 'none' })
  assert.equal((await call('observe')).failureReason, '', '隐藏的旧报错不是额度证据')
  await page.evaluate(id => {
    const n = document.querySelector(`.react-flow__node[data-id="${id}"]`)
    n.querySelector('#quota-result').remove(); n.querySelector('[contenteditable]').remove()
    n.querySelector('[data-canvas-open-resource-id]').dataset.canvasGenerationState = 'pending'
    n.insertAdjacentHTML('beforeend', '<div role="status" aria-label="审核不通过">审核不通过</div>')
  }, payload.nodeId)
  // An explicit retry restores a draft on this same node (the MAIN-world
  // native-draft bridge has its own fixture), never uses create-node.
  payload = { ...payload, job: { ...job, id: 'retry-job', retryOf: job.id, retryGenerationKey: 'a'.repeat(64), target: { canvasUrl: payload.canvasURL, nodeId: payload.nodeId }, references: [], prompt: '修改后的内容\n第二行' } }
  await page.locator('[data-canvas-generation-composer] .cards').evaluate(e => { e.innerHTML = '' })
  await page.addStyleTag({ content: '[data-canvas-open-resource-id] { min-height: 30px; background: #ddd }' })
  assert.equal((await call('create-node')).code, 'uncertain')
  const retryReady = await call('retry-node'); assert.equal(retryReady.ok, true, JSON.stringify(retryReady))
  assert.equal((await call('configure')).ok, true)
  assert.equal((await call('prepare-prompt')).ok, true)
  assert.equal((await call('verify')).ok, true)
  assert.equal((await call('commit')).ok, true)
  assert.equal((await call('commit')).ok, false)
  assert.equal(await page.evaluate(() => creates), 1, 'retry uses the original node')
  assert.equal(await page.evaluate(() => submits), 2, 'one additional click only after explicit retry')
  assert.equal(await page.evaluate(() => chatSubmits), 0)
  await page.goto(payload.canvasURL); await page.addScriptTag({ content: script })
  payload = { canvasURL: payload.canvasURL, job: { ...job, id: 'native', referenceMode: 'canvas-v1' } }
  payload.nodeId = (await call('create-node')).nodeId
  assert.equal((await call('configure')).ok, true)
  assert.equal((await call('prepare-native')).ok, true)
  await page.evaluate(() => {
    window.nativeChecks = 0
    chrome.runtime.sendMessage = async message => {
      if (message.type !== 'verify-native-references') throw Error('unexpected request')
      nativeChecks++
      return { ok: nativeChecks < 2, code: 'uncertain' }
    }
  })
  assert.equal((await call('commit')).code, 'uncertain', 'changed native references block the final click')
  assert.equal(await page.evaluate(() => submits), 0)
  await page.evaluate(() => { chrome.runtime.sendMessage = async () => { nativeChecks++; return { ok: true } } })
  assert.equal((await call('commit')).ok, true)
  assert.equal((await call('commit')).ok, false)
  assert.equal(await page.evaluate(() => nativeChecks), 4, 'native references checked before and immediately at dispatch')
  assert.equal(await page.evaluate(() => submits), 1)
  assert.equal(await page.evaluate(() => uploads + chatSubmits), 0)
  await page.goto(payload.canvasURL); await page.addScriptTag({ content: script })
  payload = { canvasURL: payload.canvasURL, job: { ...job, model: 'seedance-2.0' } }
  payload.nodeId = (await call('create-node')).nodeId
  const blocked = await call('configure'); assert.equal(blocked.code, 'model_access'); assert.equal(blocked.step, 'model-access')
  assert.equal(await page.evaluate(() => submits), 0)
  await page.goto(payload.canvasURL); await page.addScriptTag({ content: script })
  payload = { canvasURL: payload.canvasURL, job: { ...job, title: '镜头 007', references: [], batch: { id: 'batch' } } }
  payload.nodeId = (await call('create-node')).nodeId
  await page.evaluate(id=>{
    const root=document.createElement('div');root.dataset.canvasNodeTitle=id
    root.innerHTML='<div title="双击编辑标题"><span><span aria-hidden="true">图标</span><span>视频</span></span><span>2048 × 2048</span></div>'
    document.querySelector('[role=application]').append(root)
    window.renames=0
    const label=root.firstElementChild.firstElementChild
    label.ondblclick=()=>{
      const input=document.createElement('input');input.setAttribute('aria-label','编辑素材标题');input.value=label.lastElementChild.textContent;label.lastElementChild.replaceWith(input)
      input.onkeydown=e=>{if(e.key==='Enter'){const text=document.createElement('span');text.textContent=input.value;input.replaceWith(text);renames++}}
    }
  },payload.nodeId)
  assert.equal((await call('read-name')).title,'视频')
  assert.equal((await call('rename-node',{originalTitle:'视频'})).ok,true)
  assert.equal((await call('rename-node',{originalTitle:'视频'})).ok,true,'lost rename response is reconciled without another edit')
  assert.equal(await page.evaluate(()=>renames),1)
  assert.equal((await call('verify-name')).ok,true)
  assert.equal((await call('restore-batch-draft')).ok,true,'empty recreated draft restores the original model/parameters')
  assert.equal((await call('prepare-prompt')).ok,true)
  await page.locator('[contenteditable]').last().fill('用户修改后的正文')
  assert.equal((await call('restore-batch-draft')).code,'uncertain','manual edits are not overwritten')
  await page.evaluate(()=>document.querySelector('[data-canvas-node-title] [title] > span').lastElementChild.textContent='用户改名')
  assert.equal((await call('rename-node',{originalTitle:'视频'})).code,'uncertain')
  assert.equal(await page.evaluate(()=>submits+chatSubmits+uploads),0)
  console.log('PASS: native title edit and readback, empty draft recovery, manual edit protection, exact video node, menus, references, single submit and no real generation')
} finally { await browser.close() }

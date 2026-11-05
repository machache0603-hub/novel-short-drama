// Browser plugin is unavailable in this environment. This isolated Playwright
// fixture exercises DOM actions without contacting Doubao or generating media.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
await page.route('https://www.doubao.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head><meta charset="utf-8"></head><body><aside><video src="https://media.example/old.mp4"></video></aside><div id="messages"></div><div id="input-engine-container"><p>视频生成</p><button>Seedance 2.0 Fast</button><button>15秒</button><button>16:9</button><button>720p</button><textarea></textarea><button id="flow-end-msg-send">发送</button></div><script>
window.listener=null;window.clicks=0;window.chrome={runtime:{id:'test',onMessage:{addListener(fn){window.listener=fn}}}};
document.querySelector('#flow-end-msg-send').onclick=()=>{window.clicks++;const prompt=document.querySelector('textarea').value;const m=document.createElement('div');m.dataset.testid='send_message';m.innerText=prompt;document.querySelector('#messages').append(m);const result=document.createElement('div');result.dataset.testid='receive_message';result.innerText='正在生成';document.querySelector('#messages').append(result);document.querySelector('textarea').value='';history.pushState({},'','/chat/qa-session');};
</script></body></html>` }))
const script = await readFile(new URL('../doubao-browser/adapter.js', import.meta.url), 'utf8')
const job = { id: 'one', model: 'seedance-2.0-fast', prompt: '人物参考：图片1 林昭\n镜头一：林昭坐在营地。\n& <标签> “引号”', params: { durationSec: 15, aspectRatio: '16:9', resolution: '720p' } }
async function call(command, payload) { return page.evaluate(({ command, payload }) => new Promise(resolve => window.listener({ channel: 'mojian-video', command, payload }, { id: 'test' }, resolve)), { command, payload }) }
try {
  await page.goto('https://www.doubao.com/chat/'); await page.addScriptTag({ content: script })
  assert.equal((await call('enter', {})).ok, true)
  const preparation = await call('prepare', { job, images: [] }); assert.equal(preparation.ok, true, JSON.stringify(preparation))
  assert.equal(await page.locator('textarea').inputValue(), job.prompt)
  assert.equal((await call('commit', { job })).ok, true)
  assert.equal(await page.evaluate(() => window.clicks), 1)
  assert.equal((await call('observe', { job, sessionURL: 'https://www.doubao.com/chat/qa-session' })).videoURL, '')
  assert.equal((await call('commit', { job })).ok, false)
  assert.equal(await page.evaluate(() => window.clicks), 1)
  await page.evaluate(() => { const video = document.createElement('video'); video.src = 'https://media.example/new.mp4'; Object.defineProperty(video, 'readyState', { value: 1 }); document.querySelector('[data-testid=receive_message]').append(video) })
  assert.equal((await call('observe', { job, sessionURL: 'https://www.doubao.com/chat/qa-session' })).videoURL, 'https://media.example/new.mp4')
  assert.equal((await call('observe', { job, sessionURL: 'https://www.doubao.com/chat/other' })).ok, false)
  await page.reload(); await page.addScriptTag({ content: script })
  assert.equal((await call('commit', { job })).ok, false)
  await page.goto('https://www.doubao.com/chat/'); await page.addScriptTag({ content: script })
  assert.equal((await call('prepare', { job: { ...job, params: { ...job.params, durationSec: 10 } }, images: [] })).ok, false)
  assert.equal(await page.evaluate(() => window.clicks), 0)
  await page.goto('https://www.doubao.com/chat/create-video'); await page.addScriptTag({ content: script })
  assert.equal((await call('enter', {})).ok, false)
  assert.equal((await call('prepare', { job, images: [] })).ok, false)
  assert.equal(await page.evaluate(() => window.clicks), 0)

  for (const viaMenu of [false, true]) {
    await page.goto('https://www.doubao.com/chat/'); await page.addScriptTag({ content: script })
    await page.evaluate(viaMenu => {
      const container = document.querySelector('#input-engine-container'); const original = container.innerHTML
      container.innerHTML = '<textarea></textarea>'
      const skill = document.createElement('button'); skill.textContent = '视频生成'; skill.hidden = viaMenu
      skill.onclick = () => { window.entries = (window.entries || 0) + 1; container.innerHTML = original }
      container.append(skill)
      if (viaMenu) { const more = document.createElement('button'); more.dataset.testid = 'skill_bar_button_more'; more.textContent = '技能'; more.onclick = () => { skill.hidden = false; more.remove() }; container.append(more) }
    }, viaMenu)
    assert.equal((await call('enter', {})).ok, true)
    assert.equal(await page.evaluate(() => window.entries), 1)
    assert.equal(await page.evaluate(() => window.clicks), 0)
  }
  console.log('PASS: homepage entry, skills menu, obsolete-route rejection, prompt preservation, one submit, old-video exclusion, exact session, reload guard, unsupported-parameter guard')
} finally { await browser.close() }

// 可重复的隔离性能夹具。真实 Chrome、真实 PNG/JPEG；不访问生产或调用生成。
// node scripts/canvas-zoom.browser.mjs --dist <构建目录> --out <证据目录> [--nodes 300,600]
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, writeFileSync, existsSync, createWriteStream } from 'node:fs'
import { createGzip } from 'node:zlib'
import { once } from 'node:events'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../..')
const args = process.argv.slice(2), arg = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback
const dist = resolve(arg('--dist', resolve(here, '../dist'))), out = resolve(arg('--out', resolve(tmpdir(), 'canvas-zoom-qa')))
const counts = arg('--nodes', '300,600').split(',').map(Number)
const cycles = Number(arg('--cycles', '5'))
const probePortInverse = args.includes('--probe-port-inverse')
const fullCompositorTrace = args.includes('--full-compositor-trace')
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || resolve(repo, 'services/doubao-host/node_modules/playwright'))
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const fixturePage = await browser.newPage()
const images = await fixturePage.evaluate(() => {
  const result = {}
  for (let family = 0; family < 12; family++) for (const size of [256, 512, 1024, 2048]) {
    const ratio = [16/9, 1, 3/4, 4/3][family % 4]
    const canvas = document.createElement('canvas')
    canvas.width = ratio > 1 ? size : Math.round(size * ratio)
    canvas.height = ratio > 1 ? Math.round(size / ratio) : size
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = `hsl(${family * 29},78%,54%)`; ctx.fillRect(0, 0, canvas.width, canvas.height)
    // 每张有稳定的非背景中心区，条纹和文字用于观察清晰度变化。
    ctx.fillStyle = `hsl(${family * 29 + 70},75%,68%)`
    for (let y = 0; y < canvas.height; y += size / 12) ctx.fillRect(0, y, canvas.width, size / 32)
    ctx.fillStyle = '#fff'; ctx.font = `${size / 15}px sans-serif`; ctx.fillText(`LOCAL ${family}`, size / 20, size / 7)
    result[`${family}:${size}`] = { mime: family % 2 ? 'image/jpeg' : 'image/png', width: canvas.width, height: canvas.height,
      bytes: canvas.toDataURL(family % 2 ? 'image/jpeg' : 'image/png', 0.9).split(',')[1] }
  }
  return result
})
await fixturePage.close()
for (const entry of Object.values(images)) entry.buffer = Buffer.from(entry.bytes, 'base64')
const owner = 99896, now = '2026-11-14T10:00:00Z'
let workflow, calls = []
const attachment = (i, video = false) => ({ assetId: `zoom-${i}`, name: `本地素材-${i}${video ? '.mp4' : i % 2 ? '.jpg' : '.png'}`, kind: video ? 'video' : 'img', mime: video ? 'video/mp4' : i % 2 ? 'image/jpeg' : 'image/png', size: 102400 })
function makeWorkflow(count) {
  const columns = count === 600 ? 30 : 20
  const nodes = Array.from({ length: count }, (_, i) => {
    const role = i % 5 < 3 ? 'image' : i % 5 === 3 ? 'video' : 'work'
    const base = { id: `n-${i}`, title: `性能任务 ${i}`, role, x: i % columns * 320, y: Math.floor(i / columns) * 360,
      input: '本地测试文字 '.repeat(20), instructions: '', reads: [], writes: [], attachments: [], model: role === 'image' ? 'image:qa' : '' }
    if (role === 'image') Object.assign(base, { attachments: [attachment(i)], imageCurrentId: `v-${i}`,
      image: { prompt: '隔离画布，不生成', resolution: '2K', aspectRatio: '16:9', references: [] },
      imageHistory: [{ id: `v-${i}`, source: 'uploaded', attachment: attachment(i), createdAt: now }] })
    if (role === 'video') Object.assign(base, { resultCurrentId: `v-${i}`, resultHistory: [{ id: `v-${i}`, runId: `r-${i}`, createdAt: now,
      state: { status: 'done', output: '', outputAssetId: `zoom-${i}`, outputAssetName: `本地视频-${i}.mp4`, outputMime: 'video/mp4', generationId: `v-${i}` } }] })
    return base
  })
  return { id: `wf_zoom_${count}`, name: `隔离性能画布 ${count}`, updatedAt: now, nodes, groups: [],
    edges: nodes.filter((_, i) => i % columns !== columns - 1).map(n => ({ from: n.id, to: `n-${Number(n.id.slice(2)) + 1}` })) }
}
const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost'), p = u.pathname
  const call = { path: p, query: u.search, method: req.method, at: Date.now() }; calls.push(call)
  const json = (data, status = 200) => { call.status = status; res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ code: status === 200 ? 0 : 60001, data, message: status === 200 ? '' : '隔离夹具未支持此请求' })) }
  if (p.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(null, 405)
    if (p === '/api/users/me') return json({ id: owner, nickname: '性能验收', role: 'user' })
    if (p === '/api/workflows') return json([{ id: workflow.id, name: workflow.name, nodeCount: workflow.nodes.length, updatedAt: now }])
    if (p === `/api/workflows/${workflow.id}/canvas` || p === `/api/workflows/${workflow.id}`) return json({ workflow, historyIndexed: true })
    if (p.endsWith('/video-batch')) return json(null)
    if (p.endsWith('/video-runs') || p.endsWith('/devices')) return json([])
    if (p === '/api/workflows/task-defaults') return json({ revision: 0, items: {} })
    if (p === '/api/workflows/video-models') return json({ list: [], protocols: [] })
    if (p === '/api/workflows/image-models') return json({ list: [{ ref: 'image:qa', name: '隔离图片', ready: true, capabilities: { resolutions: ['2K'], aspectRatios: ['16:9'], qualities: ['auto'], defaultResolution: '2K', defaultQuality: 'auto', maxReferences: 14 } }] })
    if (['/api/workflows/models', '/api/workflows/templates', '/api/presets/characters', '/api/assets/download-states'].includes(p) || p.endsWith('/history')) return json([])
    if (p === '/api/wallet') return json({ available: '100', balance: '100', currency: 'CNY', entries: [], charges: [] })
    if (p === '/api/assets/media-manifest') return json({ ownerId: owner, assets: (u.searchParams.get('ids') || '').split(',').map(id => ({ id, version: 'zoom-v1', kind: Number(id.split('-').at(-1)) % 5 === 3 ? 'video' : 'img', mime: 'image/png', size: 102400 })) })
    if (p.endsWith('/preview')) {
      const i = Number(p.match(/zoom-(\d+)/)?.[1] || 0), size = Number(u.searchParams.get('size') || 512), data = images[`${i % 12}:${size}`]
      if (!data) return json(null, 400)
      res.writeHead(200, { 'Content-Type': data.mime, 'X-Asset-Version': 'zoom-v1', 'Cache-Control': 'no-store' }); return res.end(data.buffer)
    }
    if (p.endsWith('/image-generation')) return json(workflow.nodes.find(n => p.includes(`/nodes/${n.id}/`)))
    return json(null, 404)
  }
  const file = resolve(dist, '.' + (p === '/' ? '/index.html' : p))
  if (!file.startsWith(dist) || !existsSync(file)) { call.status = 404; res.writeHead(404); return res.end() }
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' })[extname(file)] || 'application/octet-stream')
  res.end(readFileSync(file))
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))] || 0

const count = counts[0]; assert([300,600].includes(count)); workflow=makeWorkflow(count)
const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1,serviceWorkers:'block'})
const errors=[],external=[];let active=0,peak=0
await context.route(url=>!url.href.startsWith(origin)&&!['blob:','data:','about:'].includes(url.protocol),route=>{external.push(route.request().url());return route.abort()})
await context.route('**/api/assets/*/preview?*',async route=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,40));await route.continue();active--})
await context.addInitScript(({owner,id,count})=>{
 localStorage.setItem('mojian-theme','dark');localStorage.setItem(`mojian-flow-last-wf:user:${owner}`,id)
 localStorage.setItem(`mojian-flow-viewport-v2:${id}`,JSON.stringify({version:1,center:{x:count===600?4750:3150,y:count===600?3520:2650},zoom:.1}))
 window.__measure={active:false,tasks:[],frames:[],views:[]}
 document.addEventListener('flowviewport',e=>window.__measure.views.push(e.detail),true)
 new PerformanceObserver(list=>{if(window.__measure.active)window.__measure.tasks.push(...list.getEntries().map(t=>t.duration))}).observe({type:'longtask'})
 const tick=t=>{if(window.__measure.active)window.__measure.frames.push(t);requestAnimationFrame(tick)};requestAnimationFrame(tick)
},{owner,id:workflow.id,count})
const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message))
const loaded=()=>page.locator('[data-node-id] img').evaluateAll(es=>({images:es.length,ready:es.filter(e=>e.complete&&e.naturalWidth).length,videoThumbnails:es.filter(e=>e.complete&&e.naturalWidth&&e.closest('[data-node-role="video"]')).length,videos:document.querySelectorAll('[data-node-id] video').length}))
const zoom=()=>page.evaluate(()=>Number(document.querySelector('[data-canvas-grid]').nextElementSibling.style.transform.match(/scale\(([^)]+)\)/)[1]))
async function toZoom(target){
 await page.mouse.move(720,180)
 const start=await zoom(),down=start>target
 for(let i=0;i<45;i++){const z=await zoom();if(down?z<=target*1.001:z>=target*.999)break;await page.mouse.wheel(0,down?120:-120);await page.waitForTimeout(35)}
 const z=await zoom();assert(z>=target/1.13&&z<=target*1.13,`zoom target ${target}, actual ${z}`)
}
async function measure(name,fn){await page.evaluate(()=>{window.__measure.active=true;window.__measure.tasks=[];window.__measure.frames=[]});await fn();await page.waitForTimeout(1000);const m=await page.evaluate(()=>{window.__measure.active=false;return window.__measure});const deltas=m.frames.slice(1).map((t,i)=>t-m.frames[i]);return {name,longTasks:m.tasks.length,max:Math.max(0,...m.tasks),mean:deltas.reduce((a,b)=>a+b,0)/deltas.length,p95:percentile(deltas,.95)}}
async function pan(){for(let j=0;j<5;j++){
 const point=await page.evaluate(()=>{
  const v=window.__measure.views.at(-1)
  const boxes=[...document.querySelectorAll('[data-node-id]')].map(e=>{const m=e.style.transform.match(/translate\(([^p]+)px,\s*([^p]+)px\)/);return{x:Number(m[1]),y:Number(m[2]),w:parseFloat(e.style.width),h:parseFloat(e.style.height)}})
  for(let y=180;y<850;y+=23)for(let x=100;x<1350;x+=23){const e=document.elementFromPoint(x,y);if(e?.closest('button,input,textarea,[data-scroll],[role="toolbar"],[data-node-id],svg,[data-canvas-navigation]'))continue
   const wx=x/v.zoom+v.x,wy=y/v.zoom+v.y
   if(!boxes.some(b=>wx>=b.x&&wx<=b.x+b.w&&wy>=b.y&&wy<=b.y+b.h))return{x,y}
  }
  throw Error('no background point')
 })
 const before=await page.evaluate(()=>window.__measure.views.at(-1))
 await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+(j%2?-100:100),point.y+70,{steps:24});await page.mouse.up();await page.waitForTimeout(100)
 const after=await page.evaluate(()=>window.__measure.views.at(-1));assert(before.x!==after.x||before.y!==after.y,JSON.stringify({message:'pan must move real viewport',before,after,point}))
}}
try{
 await page.goto(origin+'/#/storyboard-flow');await page.locator('[data-node-id]').first().waitFor({state:'attached'});await page.waitForTimeout(20000)
 const cold=await loaded();if(args.includes('--accept')){assert.equal(cold.ready,count*.8);assert.equal(cold.videoThumbnails,count*.2);assert.equal(cold.videos,0);assert(peak<=4)};await page.screenshot({path:resolve(out,'cold-overview.png')});console.log(JSON.stringify({cold,peak}))
 await page.mouse.move(720,500);await toZoom(.5);await page.waitForTimeout(5000)
 const warm=await loaded();const rows=[];rows.push(await measure('loaded-half-pan',pan))
 rows.push(await measure('loaded-zoom',async()=>{for(let i=0;i<3;i++){await toZoom(.1);await toZoom(.62);await page.waitForTimeout(800)}}))
 await toZoom(.1);await page.waitForTimeout(3000);const overview=await loaded();await page.screenshot({path:resolve(out,'warm-overview.png')})
 rows.push(await measure('loaded-overview-pan',pan))
 assert.deepEqual(errors,[]);assert.deepEqual(external,[])
 const result={count,cold,warm,overview,peak,rows,errors,external,requests:calls.filter(c=>c.path.endsWith('/preview')).length};writeFileSync(resolve(out,'scenario.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result))
}finally{await context.close();await browser.close();server.close()}

import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url), modules = new Map()
function load(path) {
  if (modules.has(path)) return modules.get(path).exports
  const source = readFileSync(path, 'utf8')
  const module = { exports: {} }
  modules.set(path, module)
  const localRequire = name => {
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts', base + '.tsx'].find(existsSync))
  }
  new Function('module', 'exports', 'require', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(module, module.exports, localRequire)
  return module.exports
}
const logic = name => load(fileURLToPath(new URL(`../src/pages/storyboard-flow/logic/${name}.ts`, import.meta.url)))
const { mergeImageRatios } = logic('canvasImageRatios')

test('画布重挂载保留最小已解码预览，活动 URL 不因内存淘汰失效', () => {
  const { createCanvasPreviewMemory } = logic('canvasPreviewMemory')
  const revoked = [], memory = createCanvasPreviewMemory('owner:canvas', 100, url => revoked.push(url))
  const first = memory.keep('a', 'blob:a', 60)
  memory.release('a', first)
  assert.equal(memory.get('a').source, 'blob:a')
  memory.retain('a', first)
  const second = memory.keep('b', 'blob:b', 60)
  assert.equal(memory.get('a'), first); assert.deepEqual(revoked, [])
  memory.release('b', second)
  assert.equal(memory.get('b'), undefined); assert.deepEqual(revoked, ['blob:b'])
  memory.release('a', first); memory.clear()
  assert.deepEqual(revoked, ['blob:b', 'blob:a'])
})

test('预览缓存在画布和账号间隔离，拒绝或删除立即失效', () => {
  const { createCanvasPreviewMemory } = logic('canvasPreviewMemory')
  const revoked = [], a = createCanvasPreviewMemory('1:canvas', 100, url => revoked.push(url))
  const b = createCanvasPreviewMemory('2:canvas', 100, url => revoked.push(url))
  a.keep('asset', 'blob:private', 10)
  assert.equal(b.get('asset'), undefined)
  a.forget('asset'); assert.equal(a.get('asset'), undefined)
  assert.deepEqual(revoked, ['blob:private'])
})
test('预览更换像素档位与不足 0.5% 的取整误差不改变卡片几何或状态身份', () => {
  const original = new Map([['a', { width: 1920, height: 1080 }]])
  assert.equal(mergeImageRatios(original, new Map([['a', { width: 256, height: 144 }]])), original)
  assert.equal(mergeImageRatios(original, new Map([['a', { width: 512, height: 289 }]])), original)
  const changed = mergeImageRatios(original, new Map([['a', { width: 500, height: 1000 }]]))
  assert.deepEqual(changed.get('a'), { width: .5, height: 1 })
  assert.deepEqual(original.get('a'), { width: 1920, height: 1080 })
})
test('同一帧的多张图片比例合并；非法尺寸不进入已加载集合', () => {
  const previous = new Map()
  const next = mergeImageRatios(previous, new Map([['a', { width: 100, height: 100 }], ['b', { width: 800, height: 600 }], ['bad', { width: 0, height: 1 }], ['nan', { width: NaN, height: 1 }]]))
  assert.equal(previous.size, 0); assert.equal(next.size, 2)
  assert.equal(next.get('b').width, 4 / 3)
  assert.equal(mergeImageRatios(next, new Map([['a', { width: 2048, height: 2048 }]])), next)
})
const { previewCandidate, previewSizeForPixels } = load(fileURLToPath(new URL('../src/hooks/useAdaptivePreview.ts', import.meta.url)))
test('预览档位由世界尺寸、倍率和设备像素比决定，竖图按长边清晰度处理', () => {
  const view = { x: 0, y: 0, width: 1440, height: 1000, zoom: 1 }
  const box = { x: 0, y: 0, width: 236, height: 133, resource: 'owner:asset' }
  assert.equal(previewCandidate(box, view, 1).size, 256)
  assert.equal(previewCandidate({ ...box, height: 314 }, view, 1).size, 512)
  assert.equal(previewCandidate(box, { ...view, zoom: .1 }, 2).size, 256)
  assert.equal(previewCandidate(box, view, 4).size, 1024)
  assert.equal(previewSizeForPixels(16000), 2048)
})
test('缓冲区图片不升档，候选优先级以真实视口中心计算', () => {
  const view = { x: 100, y: 200, width: 1000, height: 800, zoom: 2 }
  const box = { x: 550, y: 550, width: 100, height: 100, resource: 'owner:asset' }
  assert.equal(previewCandidate({ ...box, x: 1100 }, view, 2), undefined)
  assert.equal(previewCandidate({ ...box, y: 1000 }, view, 2), undefined)
  assert(previewCandidate(box, view, 2).distance < previewCandidate({ ...box, x: 150 }, view, 2).distance)
})

test('compact 在 0.5 进入、0.6 退出，0.55 附近往返不切换', () => {
  const { compactAtZoom } = logic('canvasWindow')
  let compact = false, changes = 0
  for (const zoom of [.56, .54, .55, .51, .5, .51, .55, .59, .55, .6, .59, .55]) {
    const next = compactAtZoom(compact, zoom)
    if (next !== compact) changes++
    compact = next
  }
  assert.equal(changes, 2); assert.equal(compact, false)
})

test('缩小时挂载窗口扩大，放大和阈值跨越不驱逐仍需显示的节点', () => {
  const { bufferedViewport, unionCanvasWindow, needsCanvasWindow, intersects } = logic('canvasWindow')
  const initial = bufferedViewport({ x: 100, y: 100, width: 1000, height: 800, zoom: 1 })
  const overview = { x: -4000, y: -3000, width: 10000, height: 8000, zoom: .1 }
  assert.equal(needsCanvasWindow(initial, overview), true)
  const expanded = unionCanvasWindow(initial, bufferedViewport(overview))
  assert.equal(needsCanvasWindow(expanded, { x: 0, y: 0, width: 1000, height: 800, zoom: 1 }), false)
  assert.equal(intersects({ x: 5000, y: 4000, width: 200, height: 200 }, expanded, 0), true)
  assert.equal(needsCanvasWindow(expanded, { ...overview, x: 20000 }), true)
})

test('轻量概览回差独立，合并连线仍按状态、版本与原序号保持身份', () => {
  const { overviewAtZoom } = logic('canvasWindow')
  assert.equal(overviewAtZoom(false, .35), true)
  assert.equal(overviewAtZoom(true, .4), true)
  assert.equal(overviewAtZoom(true, .42), false)
  const { overviewEdgeGroups } = logic('useOverviewEdges')
  const groups = overviewEdgeGroups([
    { index: 3, edge: { d: 'M0 0L1 1', kind: '', selected: false } },
    { index: 8, edge: { d: 'M2 2L3 3', kind: '', selected: false } },
    { index: 12, edge: { d: 'M4 4L5 5', kind: '', selected: false, version: true } },
    { index: 15, edge: { d: 'M6 6L7 7', kind: 'active', selected: false } },
  ])
  assert.equal(groups.length, 3)
  assert.deepEqual(groups[0].indices, [3, 8])
  assert.equal(groups[0].d.trim(), 'M0 0L1 1 M2 2L3 3')
})

test('极小倍率回差和几何命中保留选中层级、边界及拖动中坐标', () => {
  const { rasterAtZoom } = logic('canvasWindow')
  assert.equal(rasterAtZoom(false, .14), true)
  assert.equal(rasterAtZoom(true, .17), true)
  assert.equal(rasterAtZoom(true, .18), false)
  const { hitRasterNode } = logic('useCanvasRaster')
  const nodes = [{ id: 'a', x: 10, y: 20, width: 200, height: 100, selected: true }, { id: 'b', x: 10, y: 20, width: 200, height: 100, selected: false }]
  assert.equal(hitRasterNode(nodes, 10, 20).id, 'a')
  assert.equal(hitRasterNode(nodes, 211, 100), undefined)
  assert.equal(hitRasterNode(nodes, 20, 30, new Map([['a', { x: 400, y: 400, width: 200, height: 100 }]])).id, 'b')
  assert.equal(hitRasterNode(nodes, 450, 450, new Map([['a', { x: 400, y: 400, width: 200, height: 100 }]])).id, 'a')
})

// 无新增依赖的逻辑/SSR 回归；不冒充浏览器帧率测试。
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import ts from 'typescript'
import React from 'react'
import { renderToString } from 'react-dom/server'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const cache = new Map()
let fetchUpdates
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = (name) => {
    if (name.endsWith('/api/asset')) return { assetRawUrl: (id) => '/asset/' + id, assetPreviewUrl: (id) => '/asset/' + id + '/preview?size=512' }
    if (name.endsWith('/api/workflow')) return { fetchRunUpdates: (...args) => fetchUpdates(...args) }
    if (name.endsWith('.ico')) return { default: name }
    if (name.endsWith('.css')) return new Proxy({}, { get: (_, key) => key === '__esModule' ? false : String(key) })
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts', base + '.tsx'].find(existsSync))
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}
const logic = (name) => load(resolve(root, 'src/pages/storyboard-flow/logic', name + '.ts'))

test('画布折叠分组路由隐藏内部边且保留外部平行边与原索引', () => {
  const { routeCanvasEdges } = logic('canvasEdgeRouting')
  const boxes = new Map([
    ['root', { x: 0, y: 100, width: 236, height: 133 }],
    ['a', { x: 400, y: 0, width: 236, height: 133 }],
    ['b', { x: 400, y: 220, width: 236, height: 133 }],
  ])
  const edges = [{ from: 'a', to: 'b' }, { from: 'root', to: 'a' }, { from: 'root', to: 'b' }]
  const groups = [{ id: 'folded', name: '组', nodeIds: ['a', 'b'], collapsed: true }]
  const before = structuredClone({ boxes, edges, groups })
  const routes = routeCanvasEdges(edges, boxes, groups)
  assert.equal(routes.length, 3)
  assert.equal(routes[0].hidden, true)
  assert.equal(routes[0].d, '')
  assert.equal(routes[0].bounds, undefined)
  assert.ok(routes[1].d && routes[2].d)
  assert.notEqual(routes[1].d, routes[2].d)
  assert.deepEqual(routes.slice(1).map(route => route.d), routeCanvasEdges(edges.slice(1), boxes, groups).map(route => route.d))
  assert.deepEqual({ boxes, edges, groups }, before)
})

test('整理居中适配包含跨层连线和反向端口曲线的完整边界', () => {
  const { canvasFitBoxes, routeCanvasEdges } = logic('canvasEdgeRouting')
  const { fitCanvasViewport } = logic('canvasViewport')
  const boxes = new Map(['a', 'b', 'c'].map((id, i) => [id, { x: i * 376, y: 80, width: 236, height: 133 }]))
  const routes = routeCanvasEdges([{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c' }, { from: 'a', to: 'c', fromSide: 'left', toSide: 'right' }], boxes)
  assert.ok(routes[3].bounds.left < 0 && routes[3].bounds.right > 988)
  const viewport = { width: 1200, height: 800 }
  const { pan, zoom } = fitCanvasViewport(canvasFitBoxes(boxes, routes), viewport)
  for (const { bounds } of routes) {
    assert.ok(bounds.left * zoom + pan.x >= 0)
    assert.ok(bounds.right * zoom + pan.x <= viewport.width)
    assert.ok(bounds.top * zoom + pan.y >= 0)
    assert.ok(bounds.bottom * zoom + pan.y <= viewport.height)
  }
})

test('路由卡片几何按当前图片比例和统一文字卡片尺寸派生', () => {
  const { canvasNodeBoxes } = logic('canvasEdgeRouting')
  const nodes = [{ id: 'text', role: 'work', x: 0, y: 0 }, {
    id: 'image', role: 'image', x: 400, y: 0, imageCurrentId: 'portrait',
    attachments: [{ kind: 'img', assetId: 'old' }],
    imageHistory: [{ id: 'old', attachment: { kind: 'img', assetId: 'old' } }, { id: 'portrait', attachment: { kind: 'img', assetId: 'new' } }],
  }]
  const sizes = new Map([['old', { width: 1600, height: 900 }], ['new', { width: 900, height: 1600 }]])
  const boxes = canvasNodeBoxes(nodes, sizes)
  assert.equal(boxes.get('text').width, 236)
  assert.equal(boxes.get('text').height, 236 * 9 / 16)
  assert.equal(boxes.get('image').height, 234 * 1600 / 900 + 2)
  assert.equal(boxes.get('image').outputPorts[0].offset, boxes.get('image').height / 2)
})

test('图片短标题识别场景人物道具声明，优先生成主体并跳过补充资料', () => {
  const { imagePromptTitle } = logic('imageTaskTitle')
  const examples = [
    ['这个场景是青阳镇，白天', '青阳镇'],
    ['这个人物是林天，身穿青衣', '林天'],
    ['这个道具是灵石袋，用于装灵石', '灵石袋'],
    ['该场景为珍宝阁大厅。古风，静态。', '珍宝阁大厅'],
    ['这位角色叫做苏晚，年轻药师。', '苏晚'],
    ['这件道具名为“玄铁剑”，剑身黑色。', '玄铁剑'],
    ['人物姓名是：林天，表情自然', '林天'],
    ['场景名称为青阳镇药铺，柔和日光', '青阳镇药铺'],
    ['本次生成的道具是一个药瓶，古朴陶瓷。', '药瓶'],
    ['画面中的人物名叫林天，身穿长袍。', '林天'],
    ['16:9，国风；这个道具是一把青铜长剑，白色背景。', '青铜长剑'],
    ['道具名称：灵石袋，用于装灵石', '灵石袋'],
    ['物品名：琉璃灯', '琉璃灯'],
    ['【道具设定】\n灵石袋：青布缝制，金线纹饰。', '灵石袋'],
    ['【物品名称】琉璃灯', '琉璃灯'],
    ['生成灵石袋的道具三视图。这个人物是林天，这个场景是珍宝阁。', '灵石袋'],
    ['这个场景是珍宝阁。绘制道具青铜剑三视图。', '青铜剑'],
    ['生成一件道具：玄铁剑。人物名称：林天。', '玄铁剑'],
    ['这个道具是玄铁剑。生成林天人物肖像。', '林天'],
    ['不要在画面中生成林天肖像。这个场景是珍宝阁。', '珍宝阁'],
    ['人物是无，道具是灵石袋', '灵石袋'],
    ['参考图中的人物是林天，本次生成灵石袋的道具三视图', '灵石袋'],
    ['这个道具是灵石袋，场景是珍宝阁大厅', '灵石袋'],
    ['场景名称：道具店，温暖光线。', '道具店'],
    ['人物名称：林天，年轻剑客，青衣。', '林天'],
    ['【人物名称】林天', '林天'],
    ['【场景名称】青阳镇珍宝阁大厅', '青阳镇珍宝阁大厅'],
    ['场景名称：青阳镇珍宝阁大厅，白日，内。', '青阳镇珍宝阁大厅'],
    [`【画质与风格】\n${'16:9 横屏，东方唯美国风，柔和光线。'.repeat(8)}\n【场景设定】\n青阳镇珍宝阁大堂，白日，内，古风，静态。`, '青阳镇珍宝阁大堂'],
    ['生成林天的人物三视图。场景：珍宝阁。角色资料：林天与掌柜仅供参考。', '林天'],
    ['生成人物林天三视图。场景：珍宝阁。', '林天'],
    ['古风少女全身立绘，青衣，柔和光线', '古风少女'],
    ['请不要再生成林天的人物肖像。场景名称：青阳镇大堂', '青阳镇大堂'],
    ['不再生成林天肖像。场景名称：青阳镇大堂', '青阳镇大堂'],
    ['绘制青阳镇空镜，不要人物、人像、路人；角色资料：林天仅供风格参考。', '青阳镇'],
    ['{{图片:node-private:林天.png}}，生成无人的青阳镇街道场景', '青阳镇街道'],
    ['{{参考图：private-asset-id}}，场景名称：青阳镇珍宝阁大堂', '青阳镇珍宝阁大堂'],
    ['【角色设定】\n林天：年轻剑客，身穿青衣。', '林天'],
    ['林天站在竹林中，手持长剑。不要人物文字水印。', '林天'],
    ['雨夜的古镇街道，地面倒映灯光。', '雨夜的古镇街道'],
    ['绘制雨夜古镇街景', '雨夜古镇街景'],
    ['生成古风药铺内景', '古风药铺内景'],
    ['江南小镇，白日', '江南小镇'],
    ['人物：无；场景：珍宝阁大厅', '珍宝阁大厅'],
    [`${'超高清，柔和灯光，电影质感。'.repeat(20)}\n人物名称：苏晚`, '苏晚'],
  ]
  for (const [prompt, title] of examples) assert.equal(imagePromptTitle(prompt), title, prompt)
  for (const prompt of ['{{参考图：a1b2c3d4e5f6}}，生成90度俯视场景图', '16:9，4K，国风，柔和光线。', '角色资料：林天站在店门，掌柜坐在柜台。', '场景名称：https://private.example/image.png', '人物名称：asset_001234567890', '场景：4K 超高清', '场景：3D 国风', '生成图片，不要生成人物肖像', '橘猫坐在窗台', '列车正在行驶', '汽车正在驶过街道', '林间小道', '白色长袍', '白云', '不要生成道具青铜剑三视图', '这个人物不是林天', '参考图中的人物是林天', '背景中的道具是玄铁剑', '道具资料：这个道具是灵石袋', '这个道具是{{参考图:private-id}}', '这个道具是asset_private_reference', '这个场景是https://private.example/photo.png', '这个人物是参考图中的少女', '这个道具是未知', '生成场景图', '生成道具三视图']) assert.equal(imagePromptTitle(prompt), '', prompt)
  const title = imagePromptTitle('场景名称：青阳镇山间连绵起伏的群山与云雾缭绕的古老城堡庭院')
  for (const prompt of ['这个人物是谁？', '这个道具是什么？', '这个人物是不是林天？', '这个场景是哪里？', '道具名称：待确认']) assert.equal(imagePromptTitle(prompt), '', prompt)
  assert.ok(Array.from(title).length <= 19)
  assert.ok(title.endsWith('…'))
})

test('人物命名跳过肖像立绘等图片类型，读取正文明确姓名而不猜作品角色', () => {
  const { imagePromptTitle } = logic('imageTaskTitle')
  const formats = ['人物肖像图', '角色肖像图', '角色的肖像图', '角色半身肖像图', '全身人物肖像图', '精细人物肖像图', '写实的人物肖像图', '人物立绘图', '角色全身立绘图', '人物三视图']
  for (const format of formats) {
    assert.equal(imagePromptTitle(`生成${format}，电影光影。\n这个人叫“孟文景”，是一位中年男人。`), '孟文景', format)
    assert.equal(imagePromptTitle(`生成${format}，电影光影。`), '', format)
  }
  const examples = [
    ['参考图一{{图片:sample:参考风格}}的风格，生成角色肖像图，超高细节。\n这个人叫“柳玉柔”，是一位中年女人。', '柳玉柔'],
    ['生成人物肖像图。人物名称：林天', '林天'],
    ['生成角色半身肖像图。姓名：苏晚', '苏晚'],
    ['生成角色肖像图。场景名称：珍宝阁。这个人叫“林天”。', '林天'],
    ['生成角色肖像图。场景名称：珍宝阁。人物名称：苏晚。', '苏晚'],
    ['生成全身立绘图。【场景设定】\n珍宝阁大厅\n【人物设定】\n林天：青衣剑客', '林天'],
    ['生成角色肖像图，此人名叫林天，身穿青衣', '林天'],
    ['这个人的名字是“孟文景”，中年男人', '孟文景'],
    ['此人的姓名为柳玉柔，端庄神态', '柳玉柔'],
    ['这位女子叫做苏晚，温柔药师', '苏晚'],
    ['这个人叫肖战', '肖战'],
    ['这个角色叫立夏', '立夏'],
    ['生成这个人的肖像图。这个人叫孟文景。', '孟文景'],
    ['生成他的半身肖像图。人物姓名：林天', '林天'],
    ['生成图中人物的肖像图。人物姓名：林天', '林天'],
    ['生成林天的人物肖像图。这个人叫孟文景', '林天'],
    ['生成人物林天肖像图。这个人叫孟文景', '林天'],
    ['生成角色苏晚半身肖像图', '苏晚'],
    ['生成苏晚全身肖像图', '苏晚'],
    ['《某部小说》的人物设定，生成角色肖像图。人物名称：林天', '林天'],
  ]
  for (const [prompt, expected] of examples) assert.equal(imagePromptTitle(prompt), expected, prompt)
  for (const prompt of ['人物：肖像图', '角色：全身立绘', '这个人叫谁？', '这个人不叫林天', '参考图中的这个人叫林天', '角色资料：这个人叫林天', '《某部小说》的人物，生成角色肖像图', '生成角色肖像图。场景名称：珍宝阁。', '生成角色肖像图。【场景设定】\n珍宝阁大厅', '生成这个人的肖像图', '生成他的半身肖像图', '生成图中人物的肖像图']) assert.equal(imagePromptTitle(prompt), '', prompt)
})

test('图片自动命名只处理严格占位名称，保护手工名、素材和已生成历史', () => {
  const { imageTaskTitle } = logic('imageTaskTitle')
  for (const title of ['', '图片', '图片块', '图片 1', '图片 12']) assert.equal(imageTaskTitle({ role: 'image', title }, '人物名称：林天'), '林天')
  for (const title of ['图片1', '图片里的小女孩', '人物 苏晚', '人物 · 苏晚', '道具 灵石袋', '智能改图', '青阳镇大厅', '上传原图.png']) assert.equal(imageTaskTitle({ role: 'image', title }, '人物名称：林天'), '')
  for (const node of [{ role: 'image', title: '图片', imageDisplayOnly: true }, { role: 'image', title: '图片', mediaDisplayOnly: true }, { role: 'video', title: '图片' }]) assert.equal(imageTaskTitle(node, '人物名称：林天'), '')
  const node = { role: 'image', title: '图片', attachments: [{ assetId: 'old', name: '图片.png' }], imageHistory: [{ id: 'old', attachment: { assetId: 'old', name: '图片.png' } }] }
  const before = JSON.stringify(node)
  assert.equal(imageTaskTitle(node, '人物名称：林天'), '林天')
  assert.equal(JSON.stringify(node), before)
})

test('任务模型偏好按账号与图片视频文本隔离，刷新及禁用存储仍可沿用', () => {
  const { createTaskModelPreferences } = logic('taskModelPreferences')
  const original = globalThis.localStorage, values = new Map()
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  try {
    const preferences = createTaskModelPreferences()
    preferences.remember(11, 'image', 'image-B')
    preferences.remember(11, 'video', 'video-B')
    preferences.remember(11, 'text', 'text-B')
    assert.deepEqual(createTaskModelPreferences().read(11), { image: 'image-B', video: 'video-B', text: 'text-B' })
    assert.deepEqual(preferences.read(12), {})
    preferences.remember(undefined, 'image', 'anonymous')
    assert.deepEqual(preferences.read(undefined), {})
    globalThis.localStorage.setItem = () => { throw new Error('storage blocked') }
    preferences.remember(12, 'image', 'session-image')
    assert.equal(preferences.read(12).image, 'session-image')
    preferences.remember(11, 'image', 'session-replacement')
    assert.equal(preferences.read(11).image, 'session-replacement')
    globalThis.localStorage.getItem = () => { throw new Error('storage blocked') }
    assert.equal(preferences.read(12).image, 'session-image')
    assert.equal(preferences.read(11).image, 'session-replacement')
  } finally { globalThis.localStorage = original }
})

test('新任务只沿用同类模型，复制模板和失效选择不被默认付费模型替换', () => {
  const { newTaskModel, taskModelKind } = logic('taskModelPreferences')
  const nodes = [
    { role: 'image', io: true, model: 'image-A' },
    { role: 'video', model: 'video-A' },
    { role: 'work', model: 'text-A' },
    { role: 'universal', model: 'text-B' },
    { role: 'image', model: 'not-a-generation-model', imageDisplayOnly: true },
    { role: 'video', model: 'not-a-video-model', mediaDisplayOnly: true },
    { role: 'output', model: 'not-a-text-model' },
  ]
  assert.equal(newTaskModel({ role: 'image', io: true }, nodes, {}, 'text-default'), 'image-A')
  assert.equal(newTaskModel({ role: 'video' }, nodes, {}, 'text-default'), 'video-A')
  assert.equal(newTaskModel({ role: 'work' }, nodes, {}, 'text-default'), 'text-B')
  assert.equal(newTaskModel({ role: 'universal' }, nodes, {}, 'text-default'), 'text-B')
  assert.equal(newTaskModel({}, [], {}, 'text-default'), 'text-default')
  assert.equal(newTaskModel({ role: 'image' }, [], { text: 'text-B' }, 'text-default'), '')
  assert.equal(newTaskModel({ role: 'image' }, nodes, { image: 'removed-image-B' }), 'removed-image-B')
  assert.equal(newTaskModel({ role: 'video' }, nodes, { video: 'removed-video-B' }), 'removed-video-B')
  assert.equal(newTaskModel({ role: 'image', model: 'explicit-template-A' }, nodes, { image: 'image-B' }), 'explicit-template-A')
  for (const seed of [{ io: true }, { role: 'input' }, { role: 'output' }, { role: 'image', imageDisplayOnly: true }, { role: 'video', mediaDisplayOnly: true }]) {
    assert.equal(taskModelKind(seed), null)
    assert.equal(newTaskModel(seed, nodes, { text: 'text-B', image: 'image-B', video: 'video-B' }), '')
  }
})

test('图片视频偏好连同生成参数按账号持久保存，提示词与素材不进入偏好', () => {
  const { createTaskModelPreferences, newTaskSettings } = logic('taskModelPreferences')
  const original = globalThis.localStorage, values = new Map()
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  try {
    const preferences = createTaskModelPreferences()
    preferences.rememberParameters(21, 'image', 'image-B', { aspectRatio: '3:4', resolution: '4K', quality: 'high', prompt: 'private prompt', references: [{ assetId: 'private-ref' }] })
    preferences.rememberParameters(21, 'video', 'video-B', { mode: 'frames', durationSec: 12, aspectRatio: '9:16', resolution: '720p', generateAudio: false, seed: 123, firstFrameAssetId: 'private-first', lastFrameAssetId: 'private-last' })
    preferences.remember(21, 'text', 'text-B')
    const reloaded = createTaskModelPreferences().read(21)
    assert.equal(reloaded.image, 'image-B'); assert.equal(reloaded.video, 'video-B'); assert.equal(reloaded.text, 'text-B')
    assert.deepEqual(newTaskSettings({ role: 'image' }, [], reloaded).image, { aspectRatio: '3:4', resolution: '4K', quality: 'high' })
    const video = newTaskSettings({ role: 'video' }, [], reloaded).video
    assert.equal(video.durationSec, 12); assert.equal(video.mode, 'frames'); assert.equal(video.generateAudio, false)
    assert.equal(video.firstFrameAssetId, undefined); assert.equal(video.lastFrameAssetId, undefined)
    assert.deepEqual(createTaskModelPreferences().read(22), {})
    assert.doesNotMatch([...values.values()].join(''), /private-/)
    assert.doesNotMatch([...values.values()].join(''), /private prompt/)
    preferences.rememberParameters(undefined, 'image', 'anonymous', { resolution: '4K' })
    assert.deepEqual(preferences.read(undefined), {})
  } finally { globalThis.localStorage = original }
})

test('手动恢复自动参数会覆盖旧快照，浏览器存储写入失败仍沿用本次设置', () => {
  const { createTaskModelPreferences, newTaskSettings } = logic('taskModelPreferences')
  const original = globalThis.localStorage, values = new Map()
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  try {
    const preferences = createTaskModelPreferences()
    preferences.rememberParameters(31, 'image', 'image-A', { resolution: '4K', quality: 'high' })
    preferences.rememberParameters(31, 'image', 'image-A', { resolution: '1K', quality: undefined })
    assert.equal(newTaskSettings({ role: 'image' }, [], createTaskModelPreferences().read(31)).image.quality, undefined)
    preferences.rememberParameters(31, 'image', 'image-A', {})
    assert.deepEqual(newTaskSettings({ role: 'image' }, [{ role: 'image', model: 'image-A', image: { resolution: '4K', quality: 'high' } }], createTaskModelPreferences().read(31)).image, {})
    preferences.rememberParameters(31, 'video', 'video-A', { durationSec: 15, generateAudio: false, seed: 123 })
    preferences.rememberParameters(31, 'video', 'video-A', { durationSec: 0, generateAudio: null, seed: null })
    const video = newTaskSettings({ role: 'video' }, [], createTaskModelPreferences().read(31)).video
    assert.notEqual(video.durationSec, 15); assert.notEqual(video.generateAudio, false); assert.notEqual(video.seed, 123)
    globalThis.localStorage.setItem = () => { throw new Error('blocked') }
    preferences.rememberParameters(31, 'image', 'image-B', { aspectRatio: '16:9', resolution: '2K', quality: 'auto' })
    assert.deepEqual(newTaskSettings({ role: 'image' }, [], preferences.read(31)), { model: 'image-B', image: { aspectRatio: '16:9', resolution: '2K', quality: 'auto' } })
  } finally { globalThis.localStorage = original }
})

test('历史画布回落参数只取相同模型的生成任务，保持原节点和参考资料不变', () => {
  const { newTaskSettings } = logic('taskModelPreferences')
  const nodes = [
    { role: 'image', model: 'image-A', image: { resolution: '2K', aspectRatio: '16:9', quality: 'medium', prompt: 'old', references: [{ assetId: 'old-ref' }] } },
    { role: 'image', model: 'image-B', image: { resolution: '4K', aspectRatio: '9:16', quality: 'high' } },
    { role: 'image', model: 'image-A', imageDisplayOnly: true, image: { resolution: '4K' } },
    { role: 'video', model: 'video-A', video: { durationSec: 8, mode: 'frames', firstFrameAssetId: 'old-first', lastFrameAssetId: 'old-last' } },
  ]
  const before = JSON.stringify(nodes)
  assert.deepEqual(newTaskSettings({ role: 'image' }, nodes, {}), { model: 'image-B', image: { resolution: '4K', aspectRatio: '9:16', quality: 'high' } })
  assert.deepEqual(newTaskSettings({ role: 'image' }, nodes, { image: 'image-A' }).image, { resolution: '2K', aspectRatio: '16:9', quality: 'medium' })
  const video = newTaskSettings({ role: 'video' }, nodes, {}).video
  assert.equal(video.durationSec, 8); assert.equal(video.firstFrameAssetId, undefined); assert.equal(video.lastFrameAssetId, undefined)
  const unconfigured = newTaskSettings({ role: 'image' }, nodes, { image: 'removed-model' })
  assert.equal(unconfigured.model, 'removed-model'); assert.equal(unconfigured.image?.resolution, undefined)
  assert.equal(JSON.stringify(nodes), before)
})

test('明确模板模型及参数不被偏好覆盖，纯素材和直通任务不继承生成参数', () => {
  const { newTaskSettings } = logic('taskModelPreferences')
  const preferences = { image: 'image-B', imageSettings: { model: 'image-B', params: { resolution: '4K', quality: 'high' } }, video: 'video-B', videoSettings: { model: 'video-B', params: { durationSec: 15 } } }
  const explicit = { role: 'image', model: 'image-A', image: { resolution: '1K', quality: 'auto', references: [{ assetId: 'template-ref' }], prompt: 'template' } }
  const saved = JSON.stringify(explicit)
  const result = newTaskSettings(explicit, [], preferences)
  assert.equal(result.model, 'image-A'); assert.deepEqual(result.image, explicit.image)
  result.image.references[0].assetId = 'independent-copy'
  assert.equal(explicit.image.references[0].assetId, 'template-ref')
  assert.equal(JSON.stringify(explicit), saved)
  assert.equal(newTaskSettings({ role: 'image', model: 'image-B' }, [], preferences).image?.resolution, undefined)
  for (const seed of [{ role: 'input' }, { role: 'output' }, { role: 'image', imageDisplayOnly: true }, { role: 'video', mediaDisplayOnly: true }]) {
    const settings = newTaskSettings(seed, [], preferences)
    assert.equal(settings.model, ''); assert.equal(settings.image, undefined); assert.equal(settings.video, undefined)
  }
})

test('模型能力约束新视频任务默认值，移除过期分辨率时长与未开放扩展参数', () => {
  const { newTaskSettings } = logic('taskModelPreferences')
  const { videoParameterError } = logic('videoModes')
  const model = { ref: 'video-A', source: 'platform', protocol: 'yihong-seedance', defaultMode: 'text', modes: [{ id: 'text', name: '文生视频', workflow: 'fixed', durationMin: 5, durationMax: 15, durationOptions: [5, 10, 15], durationDefault: 5, aspectRatios: ['16:9', '9:16'], resolutions: ['720p'], seed: false }] }
  const preferences = { video: 'video-A', videoSettings: { model: 'video-A', params: { mode: 'frames', durationSec: 12.5, resolution: '4k', aspectRatio: '21:9', seed: 5, generateAudio: false, cameraMovement: 'fixed', firstFrameAssetId: 'stale' } } }
  const before = JSON.stringify(preferences)
  const settings = newTaskSettings({ role: 'video' }, [], preferences, '', [model])
  assert.equal(settings.model, 'video-A')
  assert.equal(videoParameterError(model, settings.video), '')
  assert.equal(settings.video.mode, 'text'); assert.notEqual(settings.video.durationSec, 12.5)
  assert.equal(settings.video.firstFrameAssetId, undefined)
  assert.equal(JSON.stringify(preferences), before)
  const unavailable = newTaskSettings({ role: 'video' }, [], { ...preferences, video: 'removed' }, '', [model])
  assert.equal(unavailable.model, 'removed'); assert.equal(unavailable.video?.durationSec, undefined)
})

test('图片参数仅保存当前模型支持的值，不把前一个模型的高规格绑定到新模型', () => {
  const { createTaskModelPreferences, newTaskSettings } = logic('taskModelPreferences')
  const original = globalThis.localStorage, values = new Map()
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  try {
    const model = { ref: 'image-lite', ready: true, capabilities: { resolutions: ['1K'], aspectRatios: ['1:1', '16:9'], qualities: [], maxReferences: 1, defaultResolution: '1K' } }
    const preferences = createTaskModelPreferences()
    preferences.rememberParameters(41, 'image', model.ref, { resolution: '4K', aspectRatio: '9:16', quality: 'high' }, model)
    const image = newTaskSettings({ role: 'image' }, [], preferences.read(41)).image
    assert.ok(!image.resolution || model.capabilities.resolutions.includes(image.resolution))
    assert.ok(!image.aspectRatio || model.capabilities.aspectRatios.includes(image.aspectRatio))
    assert.equal(image.quality, undefined)
    const stale = { image: model.ref, imageSettings: { model: model.ref, params: { resolution: '4K', aspectRatio: '9:16', quality: 'high' } } }
    const refreshed = newTaskSettings({ role: 'image' }, [], stale, '', [], [model]).image
    assert.ok(!refreshed.resolution || model.capabilities.resolutions.includes(refreshed.resolution))
    assert.ok(!refreshed.aspectRatio || model.capabilities.aspectRatios.includes(refreshed.aspectRatio))
    assert.equal(refreshed.quality, undefined)
    preferences.rememberParameters(41, 'image', 'image-A', { resolution: '4K', quality: 'high' })
    preferences.remember(41, 'image', 'image-B')
    assert.equal(newTaskSettings({ role: 'image' }, [], preferences.read(41)).image?.resolution, undefined)
  } finally { globalThis.localStorage = original }
})

test('损坏或旧版偏好安全读取，快照型号不匹配时不沿用错误参数', () => {
  const { createTaskModelPreferences, newTaskSettings } = logic('taskModelPreferences')
  const original = globalThis.localStorage, values = new Map()
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  try {
    const key = 'mojian-flow-task-models:v1:user:51'
    values.set(key, '{broken')
    assert.deepEqual(createTaskModelPreferences().read(51), {})
    values.set(key, JSON.stringify({ image: 'image-A', video: 'video-A', text: 'text-A' }))
    const legacy = createTaskModelPreferences().read(51)
    assert.equal(newTaskSettings({ role: 'image' }, [], legacy).model, 'image-A')
    values.set(key, JSON.stringify({ image: 'image-A', imageSettings: { model: 'different-image', params: { resolution: '4K' } }, video: 'video-A', videoSettings: { model: 'video-A', params: { durationSec: '15', firstFrameAssetId: 'private' } } }))
    const snapshot = createTaskModelPreferences().read(51)
    assert.equal(newTaskSettings({ role: 'image' }, [], snapshot).image?.resolution, undefined)
    const video = newTaskSettings({ role: 'video' }, [], snapshot).video
    assert.notEqual(video?.durationSec, '15'); assert.equal(video?.firstFrameAssetId, undefined)
  } finally { globalThis.localStorage = original }
})

test('图片参考汇总保留全部选择和直连图片，去重且不暗中把自身历史当参考', () => {
  const { collectImageReferences } = logic('imageReferences')
  const image = assetId => ({ assetId, kind: 'img', name: `${assetId}.png` })
  const current = image('current-result')
  const target = { id: 'target', role: 'image', attachments: [current], imageCurrentId: 'current', imageHistory: [{ id: 'current', attachment: current }], image: { prompt: '没有 @ 记号也参考所有选择', references: [image('upload-1'), image('upload-2'), image('asset-1'), image('canvas-1'), image('upload-1')] } }
  const source = { id: 'source', title: '连线素材', role: 'image', attachments: [image('canvas-1'), image('ignored-old')], imageCurrentId: 'chosen', imageHistory: [{ id: 'chosen', attachment: image('linked-current') }] }
  const snapshot = JSON.stringify(target)
  assert.deepEqual(collectImageReferences(target, [target, source], [{ from: 'source', to: 'target' }]).map(item => item.assetId), ['upload-1', 'upload-2', 'asset-1', 'canvas-1', 'linked-current'])
  assert.equal(JSON.stringify(target), snapshot)
})

test('素材另存为保留中文和真实格式，净化文件名但不修改资产', () => {
  const { saveFileName, savePickerOptions } = logic('canvasSaveFile')
  const image = { assetId: 'private/image', name: '原始图片.PNG', mime: 'image/png' }
  assert.equal(saveFileName(image, '剧照'), '剧照.PNG')
  assert.equal(saveFileName(image, '新名称.png'), '新名称.png')
  assert.equal(saveFileName(image, '../错误\0名称.exe'), '.._错误_名称.exe.PNG')
  assert.equal(saveFileName(image, 'CON'), '_CON.PNG')
  assert.equal(saveFileName({ name: '镜头 · 生成结果', mime: 'video/mp4' }), '镜头 · 生成结果.mp4')
  assert.equal(saveFileName({ name: '合法.json', mime: 'application/json' }), '合法.json')
  assert.deepEqual(savePickerOptions(image), { id: 'canvas-media', suggestedName: '原始图片.PNG', types: [{ description: '素材文件', accept: { 'image/png': ['.PNG'] } }] })
  assert.equal(image.name, '原始图片.PNG')
})

test('视频另存为使用当前任务名及原格式，改名立即生效且不改写资产或历史名称', () => {
  const { taskMediaSaveTarget, savePickerOptions } = logic('canvasSaveFile')
  const node = { role: 'video', title: '35' }
  const result = { assetId: 'video-1', name: '旧任务 · 生成结果', mime: 'video/mp4' }
  const before = structuredClone(result)
  assert.equal(savePickerOptions(taskMediaSaveTarget(result, node)).suggestedName, '35.mp4')
  node.title = '镜头 35.1'
  assert.equal(taskMediaSaveTarget(result, node).name, '镜头 35.1.mp4')
  assert.equal(taskMediaSaveTarget({ ...result, name: '原视频.webm', mime: 'video/webm' }, node).name, '镜头 35.1.webm')
  node.title = '营地.mov'
  assert.equal(taskMediaSaveTarget({ ...result, mime: 'video/quicktime' }, node).name, '营地.mov')
  node.title = '营地/石台：日间'
  assert.equal(taskMediaSaveTarget(result, node).name, '营地_石台：日间.mp4')
  assert.deepEqual(result, before)
  assert.equal(taskMediaSaveTarget(result, { ...node, title: ' ' }), result)
  const image = { assetId: 'image-1', name: '旧图.PNG', mime: 'image/png' }
  assert.equal(taskMediaSaveTarget(image, { role: 'image', title: '新图' }).name, '新图.PNG')
  assert.equal(taskMediaSaveTarget(image, { role: 'image', title: '新图', imageDisplayOnly: true }), image)
  assert.equal(taskMediaSaveTarget(result, { role: 'work', title: '文字任务' }), result)
  assert.equal(taskMediaSaveTarget(result, { role: 'input', title: '重命名的视频素材', mediaDisplayOnly: true }).name, '重命名的视频素材.mp4')
  const audio = { assetId: 'audio-1', name: '原声.wav', kind: 'audio', mime: 'audio/wav' }
  assert.equal(taskMediaSaveTarget(audio, { role: 'input', title: '音频素材', mediaDisplayOnly: true }), audio)
})

test('视频版本对比分别使用所属任务当前名称，不加入生成结果或版本说明', () => {
  const { comparisonVersion } = logic('videoComparison')
  const nodes = [{ id: 'v1', title: '旧镜头', role: 'video', model: '', input: '' }, { id: 'v2', title: '新镜头', role: 'video', model: '', input: '' }]
  const edges = [{ from: 'v1', to: 'v2', kind: 'version' }]
  const states = { v1: { status: 'done', outputAssetId: 'one', outputMime: 'video/mp4' }, v2: { status: 'done', outputAssetId: 'two', outputMime: 'video/webm' } }
  const before = structuredClone({ nodes, states })
  assert.equal(comparisonVersion(nodes[0], nodes, edges, states).name, '旧镜头.mp4')
  assert.equal(comparisonVersion(nodes[1], nodes, edges, states).name, '新镜头.webm')
  assert.deepEqual({ nodes, states }, before)
})

test('素材流式保存按块写入且只有完整成功才提交文件', async () => {
  const { writeAssetStream } = logic('canvasSaveFile')
  const events = [], chunks = [new Uint8Array([1, 2]), new Uint8Array([3])]
  const body = new ReadableStream({ start(controller) { chunks.forEach(chunk => controller.enqueue(chunk)); controller.close() } })
  const handle = { createWritable: async () => new WritableStream({ write(chunk) { events.push([...chunk]) }, close() { events.push('closed') }, abort() { events.push('aborted') } }) }
  await writeAssetStream(new Response(body), handle, new AbortController().signal)
  assert.deepEqual(events, [[1, 2], [3], 'closed'])
})

test('素材下载中断、空内容和取消不会提交部分文件', async () => {
  const { writeAssetStream } = logic('canvasSaveFile')
  for (const scenario of ['source-failure', 'empty', 'cancel']) {
    const events = [], controller = new AbortController()
    let reads = 0
    const response = new Response(new ReadableStream({ pull(source) {
      if (scenario === 'empty') { source.close(); return }
      if (reads++ === 0) source.enqueue(new Uint8Array([1]))
      else if (scenario === 'source-failure') source.error(new Error('网络中断'))
    } }))
    const handle = { createWritable: async () => new WritableStream({ write() { events.push('write'); if (scenario === 'cancel') controller.abort() }, close() { events.push('closed') }, abort() { events.push('aborted') } }) }
    await assert.rejects(writeAssetStream(response, handle, controller.signal))
    assert.ok(events.includes('aborted'), scenario)
    assert.ok(!events.includes('closed'), scenario)
  }
  let created = false
  const controller = new AbortController(); controller.abort()
  await assert.rejects(writeAssetStream(new Response('existing content'), { createWritable() { created = true } }, controller.signal), { name: 'AbortError' })
  assert.equal(created, false)
})

test('本地文件写入失败不会关闭提交原文件，媒体目标保留MIME与资产身份', async () => {
  const { writeAssetStream } = logic('canvasSaveFile')
  let closed = false
  const handle = { createWritable: async () => new WritableStream({ write() { throw new Error('磁盘空间不足') }, close() { closed = true } }) }
  await assert.rejects(writeAssetStream(new Response('data'), handle, new AbortController().signal), /磁盘空间不足/)
  assert.equal(closed, false)
  const { nodeMediaItems } = logic('nodeMedia')
  const media = nodeMediaItems({ id: 'video', title: '镜头', role: 'video' }, { outputAssetId: 'v-1', outputMime: 'video/mp4' })[0]
  assert.equal(media.assetId, 'v-1'); assert.equal(media.mime, 'video/mp4')
})

test('最后一块等待写入时取消也不会提前关闭提交文件', async () => {
  const { writeAssetStream } = logic('canvasSaveFile')
  const controller = new AbortController()
  let release, began, closed = false, aborted = false
  const started = new Promise(resolve => { began = resolve })
  const handle = { createWritable: async () => new WritableStream({ write() { began(); return new Promise(resolve => { release = resolve }) }, close() { closed = true }, abort() { aborted = true } }) }
  const saving = writeAssetStream(new Response('last block'), handle, controller.signal)
  const rejection = assert.rejects(saving, { name: 'AbortError' })
  await started
  controller.abort()
  release()
  await rejection
  assert.equal(closed, false)
  assert.equal(aborted, true)
})

test('素材响应声明长度不符时中止保存，压缩传输不误比较解压字节数', async () => {
  const { writeAssetStream } = logic('canvasSaveFile')
  let closed = false, aborted = false
  const handle = { createWritable: async () => new WritableStream({ close() { closed = true }, abort() { aborted = true } }) }
  await assert.rejects(writeAssetStream(new Response('abc', { headers: { 'Content-Length': '8' } }), handle, new AbortController().signal), /下载不完整/)
  assert.equal(closed, false); assert.equal(aborted, true)
  await writeAssetStream(new Response('abc', { headers: { 'Content-Length': '8', 'Content-Encoding': 'gzip' } }), handle, new AbortController().signal)
  assert.equal(closed, true)
})

test('素材另存请求保留鉴权和管理员查看路径，错误页拒绝但合法JSON和HTML文档可下载', async () => {
  const { openAssetContent, assetDownloadUrl } = load(resolve(root, 'src/api/asset.ts'))
  const originalFetch = globalThis.fetch, originalWindow = globalThis.window
  const signal = new AbortController().signal
  try {
    globalThis.window = { location: { search: '?adminView=42' } }
    globalThis.fetch = async (url, options) => {
      assert.equal(url, '/api/admin/users/42/view/assets/image%2F1/raw')
      assert.equal(options.credentials, 'include'); assert.equal(options.redirect, 'error')
      assert.equal(options.headers.Range, 'bytes=0-0')
      return new Response('image', { headers: { 'Content-Type': 'image/png' } })
    }
    await openAssetContent('image/1', signal, true, { name: '图.png' })
    const url = new URL(assetDownloadUrl('image/1', '中文名称.png'), 'https://local.example')
    assert.equal(url.pathname, '/api/admin/users/42/view/assets/image%2F1/raw')
    assert.equal(url.searchParams.get('filename'), '中文名称.png')
    globalThis.fetch = async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } })
    for (const target of [{ name: '图.png' }, { kind: 'video' }, { mime: 'audio/wav' }]) await assert.rejects(openAssetContent('1', signal, false, target), /错误页面/)
    await openAssetContent('1', signal, false, { name: '合法.json', mime: 'application/json' })
    globalThis.fetch = async () => new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } })
    await assert.rejects(openAssetContent('1', signal), /错误页面/)
    await assert.rejects(openAssetContent('1', signal, false, { mime: 'application/pdf' }), /错误页面/)
    await openAssetContent('1', signal, false, { name: '网页.html', mime: 'text/html' })
    globalThis.fetch = async () => new Response('{}', { status: 403 })
    await assert.rejects(openAssetContent('1', signal), /无权读取/)
  } finally { globalThis.fetch = originalFetch; if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow }
})

test('图片生成阶段百分比来自服务端或旧阶段，不用下载文案与时间伪造进度', () => {
  const { imageGenerationProgress } = logic('imageGenerationProgress')
  const { mediaNotice } = logic('nodeMedia')
  const node = { role: 'image', imageGeneration: { id: 'job', status: 'running', phase: 'downloading', notice: '图片已生成，下载保存中断，正在自动重试…' } }
  assert.equal(imageGenerationProgress(node).value, 80)
  assert.equal(mediaNotice(node), '生成中 · 阶段进度 80%')
  for (const [phase, expected] of Object.entries({ queued: 0, submitting: 10, generating: 30, downloading: 80, saving: 90, publishing: 95 })) {
    node.imageGeneration.phase = phase
    assert.equal(imageGenerationProgress(node).value, expected)
  }
  node.imageGeneration.progress = 0
  assert.equal(imageGenerationProgress(node).value, 0)
  node.imageGeneration.progress = 100
  assert.equal(imageGenerationProgress(node).value, 99)
  node.imageGeneration.progress = NaN
  assert.equal(imageGenerationProgress(node).value, 95)
  node.imageGeneration.status = 'failed'
  assert.equal(imageGenerationProgress(node), undefined)
})

test('图片任务暂停后保留旧图且停止进度展示，继续同任务后恢复阶段进度', () => {
  const Content = load(resolve(root, 'src/pages/storyboard-flow/components/MediaNodeContent.tsx')).default
  const Preview = load(resolve(root, 'src/pages/storyboard-flow/components/MediaPreview.tsx')).default
  const { imageGenerationProgress } = logic('imageGenerationProgress')
  const options = fixture(1), node = options.nodes[0]
  const attachment = { assetId: 'old-image', kind: 'img', name: '已保存.png' }
  Object.assign(node, { role: 'image', attachments: [attachment], imageCurrentId: 'previous', imageHistory: [{ id: 'previous', attachment }], imageGeneration: { id: 'pending', status: 'running', phase: 'submitting', progress: 10, paused: true, canPause: false } })
  const before = structuredClone(node)
  const paused = buildNodeViews(options)[0]
  assert.equal(imageGenerationProgress(node), undefined)
  assert.equal(paused.imagePaused, true)
  assert.equal(paused.statusCls, 'stIdle')
  assert.equal(paused.statusText, '已暂停')
  assert.equal(paused.imageProgress, undefined)
  assert.equal(paused.imageProgressCompact, false)
  const tree = elements(Content({ node: paused }))
  assert.equal(elementText(tree.find(element => element.props.role === 'status')), '已暂停')
  assert.equal(tree.find(element => element.type === Preview).props.media.assetId, attachment.assetId)
  assert.deepEqual(node, before)
  node.imageGeneration.paused = false
  const running = buildNodeViews(options)[0]
  assert.equal(running.imagePaused, false)
  assert.equal(running.statusCls, 'stRunning')
  assert.equal(running.imageProgress, 10)
  assert.equal(running.mediaItems[0].assetId, attachment.assetId)
  assert.equal(node.imageGeneration.id, 'pending')
  assert.equal(node.imageCurrentId, 'previous')
})

test('个人账号暂停兼容旧10%状态，停止后解锁，恢复后才显示真实阶段', () => {
  const { videoGenerationProgress, videoPauseReason, videoTaskPaused } = logic('videoGenerationProgress')
  const { taskCardStatus } = logic('taskCardFeedback')
  const Feedback = load(resolve(root, 'src/pages/storyboard-flow/components/TaskCardFeedback.tsx')).default
  const opts=fixture(1), node=opts.nodes[0]
  node.role='video';opts.runStatus='running'
  for (const phase of ['browser_page_changed','browser_canvas_adapter','browser_login','browser_uncertain','browser_download']) {
    const live={status:'running',output:'',tokens:0,durationMs:0,error:'当前任务需要检查',videoProgress:{kind:'stage',phase,progress:10},queue:{position:1,total:2}}
    opts.runStates={[node.id]:live}
    const before=structuredClone(live), view=buildNodeViews(opts)[0]
    assert.equal(videoTaskPaused(live,'running'),true)
    assert.equal(videoGenerationProgress(live,'running'),undefined)
    assert.equal(view.statusCls,'stIdle');assert.equal(view.statusText,'已暂停')
    assert.equal(view.queuePosition,undefined);assert.equal(view.videoProgress,undefined)
    assert.equal(taskCardStatus(view).label,'已暂停')
    assert.equal(view.error,videoPauseReason(phase))
    assert.doesNotMatch(view.error,/当前任务需要检查|https?:\/\//)
    const html=renderToString(React.createElement(Feedback,{node:view,onStopVideo:async()=>{}}))
    assert.match(html,/结束本次任务/);assert.doesNotMatch(html,/<progress|10%|阶段进度/)
    const readOnly=renderToString(React.createElement(Feedback,{node:view}))
    assert.doesNotMatch(readOnly,/<button/)
    assert.deepEqual(live,before)
  }
  opts.runStatus='stopped'
  let view=buildNodeViews(opts)[0]
  assert.equal(view.videoPaused,false);assert.equal(view.runDisabled,false);assert.equal(view.videoProgress,undefined)
  assert.equal(taskCardStatus(view).label,'已停止等待')
  opts.runStatus='running';opts.runStates[node.id]={status:'running',videoProgress:{kind:'stage',phase:'generating',progress:35}}
  view=buildNodeViews(opts)[0]
  assert.equal(view.videoPaused,false);assert.equal(view.videoProgress,35)
})

test('图片任务暂停权限只取后端 canPause，暂停后只能继续原任务', () => {
  const { imageGenerationControl } = logic('imageGenerationControl')
  for (const state of [undefined, { status: 'running' }, { status: 'failed', canPause: true }, { status: 'succeeded', paused: true, canPause: true }]) {
    const control = imageGenerationControl(state)
    assert.equal(control.canPause, false)
    assert.equal(control.canResume, false)
  }
  const running = imageGenerationControl({ status: 'running', canPause: true })
  assert.equal(running.canPause, true)
  assert.equal(running.canResume, false)
  const paused = imageGenerationControl({ status: 'running', paused: true, canPause: true })
  assert.equal(paused.canPause, false)
  assert.equal(paused.canResume, true)
  assert.match(paused.pausedLabel, /原任务已保留.*不代表上游已取消/)
})

test('图片任务暂停与继续隔离旧轮询响应，操作失败也重新读取权威状态', () => {
  const { createImageGenerationRequestGate } = logic('imageGenerationControl')
  const gate = createImageGenerationRequestGate()
  const oldRead = gate.read('workflow:node')
  assert.equal(gate.current('workflow:node', oldRead), true)
  const release = gate.begin('workflow:node')
  assert.equal(gate.read('workflow:node'), undefined)
  assert.equal(gate.current('workflow:node', oldRead), false)
  assert.throws(() => gate.begin('workflow:node'), /正在处理/)
  assert.equal(gate.current('workflow:other', gate.read('workflow:other')), true)
  release()
  assert.equal(gate.current('workflow:node', oldRead), false)
  const afterPause = gate.read('workflow:node')
  assert.equal(gate.current('workflow:node', afterPause), true)
  const releaseResume = gate.begin('workflow:node')
  assert.equal(gate.current('workflow:node', afterPause), false)
  releaseResume()
  assert.equal(gate.current('workflow:node', afterPause), false)
  assert.equal(gate.current('workflow:node', gate.read('workflow:node')), true)
})

test('图片完成必须匹配本轮新图并已显示，旧图已加载不能提前完成，切历史无进度遮罩', () => {
  const { imageGenerationProgress } = logic('imageGenerationProgress')
  const old = { id: 'old', attachment: { assetId: 'old-asset', kind: 'img' }, source: 'generated' }
  const next = { id: 'job', attachment: { assetId: 'new-asset', kind: 'img' }, source: 'generated' }
  const node = { role: 'image', imageGeneration: { id: 'job', status: 'succeeded', progress: 100, resultAssetId: 'new-asset' }, imageHistory: [old], attachments: [old.attachment] }
  const displayed = new Map([['old-asset', { width: 100, height: 100 }]])
  assert.equal(imageGenerationProgress(node, displayed).value, 99)
  node.imageHistory.push(next)
  node.attachments = [next.attachment]
  assert.equal(imageGenerationProgress(node, displayed).value, 99)
  displayed.set('new-asset', { width: 100, height: 100 })
  assert.equal(imageGenerationProgress(node, displayed), undefined)
  displayed.delete('new-asset')
  node.attachments = [old.attachment]
  assert.equal(imageGenerationProgress(node, displayed), undefined)
  delete node.imageGeneration.resultAssetId
  node.attachments = [next.attachment]
  assert.equal(imageGenerationProgress(node, displayed).value, 99)
  node.imageHistory = []
  assert.equal(imageGenerationProgress(node, displayed), undefined)
})

test('画布新图未显示时保持运行卡片，真正失败仍展示错误，下载技术文案不进title', () => {
  const { buildNodeViews } = logic('nodeViews')
  const node = { id: 'image', role: 'image', title: '图片', io: true, model: '', input: '', instr: '', reads: [], writes: [], attachments: [{ assetId: 'result', kind: 'img', name: 'result.png' }], imageHistory: [{ id: 'job', attachment: { assetId: 'result', kind: 'img' } }], imageGeneration: { id: 'job', status: 'succeeded', progress: 100, notice: '图片已生成，正在下载保存' } }
  const options = { nodes: [node], nodeById: new Map([[node.id, node]]), upstreamIdsByNode: new Map(), runStates: {}, runStatus: 'idle', selected: null, multiSelected: new Set(), settingsOpen: false, instrNodeId: null, inputNodeId: null, renamingNodeId: null, modelNames: new Map(), videoModelNames: new Map(), imageSizes: new Map() }
  let view = buildNodeViews(options)[0]
  assert.equal(view.statusCls, 'stRunning')
  assert.equal(view.imageProgress, 99)
  assert.equal(view.mediaNotice, '生成中 · 阶段进度 99%')
  options.imageSizes.set('result', { width: 1024, height: 1024 })
  view = buildNodeViews(options)[0]
  assert.equal(view.statusCls, 'stDone')
  assert.equal(view.mediaNotice, '')
  node.imageGeneration.status = 'failed'
  node.imageGeneration.error = 'no_available_account'
  view = buildNodeViews(options)[0]
  assert.equal(view.statusCls, 'stFailed')
  assert.equal(view.imageError, '本次生成未完成，请检查任务设置或联系本站客服。')
  assert.equal(view.imageProgress, undefined)
})

test('图片重新生成时保留当前原图，仅以紧凑提示展示新任务阶段，且不改任务或版本', () => {
  const Content = load(resolve(root, 'src/pages/storyboard-flow/components/MediaNodeContent.tsx')).default
  const Preview = load(resolve(root, 'src/pages/storyboard-flow/components/MediaPreview.tsx')).default
  const { equalNodeCard } = logic('useNodeCard')
  const options = fixture(1), node = options.nodes[0]
  const attachment = { assetId: 'saved-original', kind: 'img', name: '原图.png', mime: 'image/png' }
  Object.assign(node, { role: 'image', imageCurrentId: 'old-job', attachments: [attachment], imageHistory: [{ id: 'old-job', attachment, source: 'generated' }] })
  for (const [phase, progress] of Object.entries({ queued: 0, submitting: 10, generating: 30, downloading: 80, saving: 90, publishing: 95 })) {
    node.imageGeneration = { id: 'new-job', status: 'running', phase, progress }
    const before = structuredClone(node), view = buildNodeViews(options)[0]
    assert.equal(view.imageProgressCompact, true)
    assert.equal(view.statusCls, 'stRunning')
    assert.equal(view.imageProgress, progress)
    assert.equal(view.mediaItems[0].assetId, attachment.assetId)
    const tree = elements(Content({ node: view, onNaturalSize: () => {} }))
    const status = tree.find(element => element.props.role === 'status')
    assert.match(status.props.className, /generationProgressCompact/)
    assert.match(status.props['aria-label'], /当前保留已有图片；新图生成中/)
    assert.match(elementText(status), /新图生成中/)
    assert.equal(tree.find(element => element.type === Preview).props.media.assetId, attachment.assetId)
    assert.deepEqual(node, before)
    const props = { node: view, actions: {}, compact: false }
    assert.equal(equalNodeCard(props, { ...props, node: { ...view, imageProgressCompact: false } }), false)
  }
})

test('无旧图仍全幅显示进度，新图发布后的99%加载门槛不因旧图已加载而消失', () => {
  const Content = load(resolve(root, 'src/pages/storyboard-flow/components/MediaNodeContent.tsx')).default
  const options = fixture(1), node = options.nodes[0]
  Object.assign(node, { role: 'image', imageGeneration: { id: 'job', status: 'running', phase: 'submitting', progress: 10 } })
  let view = buildNodeViews(options)[0]
  assert.equal(view.imageProgressCompact, false)
  assert.equal(view.imageProgress, 10)
  assert.doesNotMatch(elements(Content({ node: view })).find(element => element.props.role === 'status').props.className, /generationProgressCompact/)
  const attachment = { assetId: 'saved-original', kind: 'img', name: '原图.png' }
  Object.assign(node, { imageCurrentId: 'old-job', attachments: [attachment], imageHistory: [{ id: 'old-job', attachment, source: 'generated' }] })
  options.imageSizes = new Map([[attachment.assetId, { width: 3840, height: 2160 }]])
  node.imageGeneration = { id: 'job', status: 'succeeded', progress: 100, resultAssetId: 'new-image' }
  view = buildNodeViews(options)[0]
  assert.equal(view.imageProgressCompact, false)
  assert.equal(view.imageProgress, 99)
  assert.equal(view.statusCls, 'stRunning')
  const next = { id: 'job', attachment: { ...attachment, assetId: 'new-image' }, source: 'generated' }
  node.imageHistory.push(next); node.imageCurrentId = next.id; node.attachments = [next.attachment]
  assert.equal(buildNodeViews(options)[0].imageProgress, 99)
  options.imageSizes.set('new-image', { width: 3840, height: 2160 })
  view = buildNodeViews(options)[0]
  assert.equal(view.imageProgress, undefined)
  assert.equal(view.statusCls, 'stDone')
  node.imageGeneration.status = 'running'
  assert.equal(buildNodeViews(options)[0].imageProgressCompact, false)
})

test('生图模型按能力限制分辨率、质量和参考图，Lite保留旧4K并阻止提交', () => {
  const { imageParameterView, imageQualityPatch } = logic('imageParameters')
  const base = { ref: 'route-image:gemini-3.1-flash-image-preview', name: 'Gemini Preview', ready: true, capabilities: { resolutions: ['1K', '2K', '4K'], aspectRatios: ['1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4'], qualities: [], maxReferences: 14, defaultResolution: '1K' } }
  for (const model of ['gemini-3.1-flash-image-preview', 'gemini-3-pro-image-preview', 'gemini-3.1-flash-image-preview-plus', 'gemini-3-pro-image-preview-plus']) {
    const view = imageParameterView({ ...base, ref: `route-image:${model}` }, { resolution: '4K', aspectRatio: '9:16', quality: 'hd' }, 14, false)
    assert.equal(view.parameterError, '')
    assert.equal(view.resolution, '4K')
    assert.deepEqual(view.resolutions.map(item => item.value), ['1K', '2K', '4K'])
    assert.deepEqual(view.qualities, [])
    assert.equal(view.quality, '')
  }
  const lite = { ...base, capabilities: { ...base.capabilities, resolutions: ['1K'], note: '仅支持 1K 输出' } }
  const draft = { prompt: '保留原提示词', resolution: '4K', quality: 'hd', references: [{ assetId: 'ref' }] }
  const liteView = imageParameterView(lite, draft, 2, false)
  assert.equal(liteView.resolution, '4K')
  assert.deepEqual(liteView.resolutions.filter(item => !item.disabled).map(item => item.value), ['1K'])
  assert.match(liteView.resolutions.find(item => item.value === '4K').label, /不支持，请重选/)
  assert.match(liteView.parameterError, /仅支持 1K.*4K.*重新选择/)
  assert.equal(draft.resolution, '4K')
  assert.match(imageParameterView(lite, { resolution: '1K' }, 15, false).parameterError, /最多支持 14 张.*15 张/)
  assert.equal(imageParameterView(lite, { resolution: '1K' }, 14, false).parameterError, '')
  const saved = JSON.parse(JSON.stringify({ ...draft, ...imageQualityPatch(base) }))
  assert.equal('quality' in saved, false)
  assert.equal(saved.prompt, draft.prompt)
  assert.equal(saved.resolution, draft.resolution)
  assert.deepEqual(saved.references, draft.references)
  const gpt = { ...base, capabilities: { ...base.capabilities, qualities: ['standard', 'hd'], defaultQuality: 'standard' } }
  assert.deepEqual(imageQualityPatch(gpt), { quality: 'standard' })
  assert.equal(imageParameterView(gpt, saved, 1, false).quality, 'standard')
  assert.equal(imageParameterView(gpt, { quality: 'hd' }, 0, false).quality, 'hd')
  const oldServer = imageParameterView(undefined, { resolution: '2K', quality: 'hd' }, 30, false)
  assert.equal(oldServer.parameterError, '')
  assert.equal(oldServer.qualities.length, 2)
  assert.equal(oldServer.resolutions.length, 3)
  assert.deepEqual(imageQualityPatch(undefined), {})
  assert.equal(imageParameterView(lite, {}, 0, true).resolutions.every(item => item.disabled), true)
  const { imageModelOptions } = logic('imageModelOptions')
  for (const name of ['gpt-image-2', 'b/gpt-image-2', 'gemini-3.1-flash-image-preview', 'gemini-3-pro-image-preview', 'gemini-3.1-flash-image-preview-plus', 'gemini-3-pro-image-preview-plus', 'gemini-3.1-flash-lite-image']) {
    const value = `route-image:${name}`
    assert.equal(imageModelOptions([], value, 'ready', '', false).find(item => item.value === value).label, `${name}（不可用，请重选）`)
  }
})

test('图片质量按协议显示并保存实际参数，旧草稿兼容且历史保留原值', () => {
  const { imageParameterView, imageQualityPatch } = logic('imageParameters')
  const ratios = ['1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4', '4:5', '5:4', '21:9']
  const gpt = { ref: 'route-image:gpt', ready: true, capabilities: { resolutions: ['1K', '2K', '4K'], aspectRatios: ratios, qualities: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'], defaultQuality: 'auto', defaultResolution: '1K', maxReferences: 14 } }
  assert.equal(imageParameterView(gpt, {}, 0, false).quality, 'auto')
  for (const quality of gpt.capabilities.qualities) {
    for (const aspectRatio of ratios) {
      const draft = { prompt: '保留原提示词', quality, aspectRatio, resolution: '2K' }
      const view = imageParameterView(gpt, draft, 2, false)
      assert.equal(view.parameterError, '')
      assert.equal(view.quality, quality)
      assert.equal(view.ratio, aspectRatio)
      assert.deepEqual(imageQualityPatch(gpt, draft), { quality })
      assert.deepEqual(view.qualities.map(item => item.label), ['自动', '低质量', '中等质量', '高质量', '超高质量', '极致质量'])
    }
  }
  assert.equal(imageParameterView(gpt, { quality: 'standard' }, 0, false).quality, 'medium')
  assert.equal(imageParameterView(gpt, { quality: 'hd' }, 0, false).quality, 'high')
  assert.deepEqual(imageQualityPatch(gpt, { quality: 'standard' }), { quality: 'medium' })
  assert.deepEqual(imageQualityPatch(gpt, { quality: 'hd' }), { quality: 'high' })
  const sync = { ...gpt, capabilities: { ...gpt.capabilities, qualities: ['auto', 'medium', 'high'] } }
  assert.match(imageParameterView(sync, { quality: 'low' }, 0, false).parameterError, /图片质量.*重新选择/)
  assert.deepEqual(imageQualityPatch(sync, { quality: 'low' }), { quality: 'low' })
  const gemini = { ...gpt, capabilities: { ...gpt.capabilities, qualities: [], defaultQuality: undefined } }
  assert.equal(imageParameterView(gemini, { quality: 'high' }, 0, false).fixedQuality, '由模型决定')
  assert.deepEqual(imageQualityPatch(gemini, { quality: 'high' }), { quality: undefined })
  const { resultParameters } = logic('nodeResultParameters')
  assert.equal(resultParameters({ params: { quality: 'high', resolution: '2K', aspectRatio: '4:5' } }), '4:5 · 2K · 质量：高质量')
  assert.equal(resultParameters({ params: { quality: 'hd', resolution: '4K' } }), '4K · 质量：高清')
  assert.equal(resultParameters({ params: { quality: 'standard' } }), '质量：标准')
  assert.equal(resultParameters({ params: { quality: 'auto' } }), '质量：自动')
  assert.equal(resultParameters({ params: { quality: 'xhigh' } }), '质量：超高质量')
  assert.equal(resultParameters({ params: { quality: 'max' } }), '质量：极致质量')
  const { resultAdoption } = logic('nodeResultSelection')
  const oldVersion = { id: 'old', attachment: { assetId: 'old-image', kind: 'img' }, source: 'generated', prompt: '旧结果提示词', model: gpt.ref, params: { quality: 'hd', resolution: '4K', aspectRatio: '9:16' } }
  const node = { id: 'image', role: 'image', imageHistory: [oldVersion], image: { quality: 'low' } }
  const adopted = resultAdoption(node, { id: 'old' })
  assert.equal(adopted.image.quality, 'hd')
  assert.equal(imageParameterView(gpt, adopted.image, 0, false).quality, 'high')
  assert.equal(imageQualityPatch(gpt, adopted.image).quality, 'high')
  assert.equal(node.imageHistory[0].params.quality, 'hd')
})

test('模型菜单显示按次、按秒和每百万 Token 输入输出价格，兼容旧列表', () => {
  const { modelPriceLabel, modelPriceDisplay } = logic('modelPriceLabel')
  assert.equal(modelPriceLabel({ mode: 'per_request', min: '0.650000', max: '0.65' }), '¥0.65/次')
  assert.equal(modelPriceLabel({ mode: 'per_request', min: '0', max: '0.000000' }), '¥0/次')
  assert.equal(modelPriceLabel({ mode: 'per_request', min: '0.000001', max: '10' }), '¥0.000001–10/次')
  assert.equal(modelPriceLabel({ mode: 'per_second', min: '0.480000', max: '0.48' }), '¥0.48/秒')
  assert.equal(modelPriceLabel({ mode: 'per_second', min: '0.38', max: '0.48' }), '¥0.38–0.48/秒')
  assert.equal(modelPriceLabel(undefined, { min: '1', max: '1' }), '¥1/次')
  assert.equal(modelPriceLabel({ mode: 'per_second', min: '0.48', max: '0.48' }, { min: '1', max: '1' }), '¥0.48/秒')
  const tokenPrice = { mode: 'per_token', input: { min: '1.000000', max: '1' }, output: { min: '5', max: '5' } }
  assert.equal(modelPriceLabel(tokenPrice), '输入 ¥1/M\n输出 ¥5/M')
  assert.match(modelPriceDisplay(tokenPrice).priceTitle, /M = 100万 Token/)
  assert.equal(modelPriceLabel({ mode: 'per_token', input: { min: '0', max: '0' }, output: { min: '0.000001', max: '10' } }), '输入 ¥0/M\n输出 ¥0.000001–10/M')
  for (const input of [undefined, { min: '', max: '1' }, { min: '-1', max: '1' }, { min: '10', max: '2' }]) assert.equal(modelPriceLabel({ ...tokenPrice, input }), undefined)
  assert.equal(modelPriceLabel({ ...tokenPrice, output: undefined }), undefined)
  for (const value of [undefined, { mode: 'per_token', min: '1', max: '1' }, { mode: 'unknown', min: '1', max: '1' }, { mode: 'per_second', min: '', max: '1' }, { mode: 'per_request', min: '-1', max: '1' }, { mode: 'per_request', min: 'NaN', max: '1' }, { mode: 'per_request', min: '2', max: '1' }]) assert.equal(modelPriceLabel(value), undefined)
  const { imageModelOptions } = logic('imageModelOptions')
  const models = [{ ref: 'route-image:fixed', name: '按次图片', ready: true, requestPrice: { min: '0.65', max: '0.65' } }, { ref: 'route-image:token', name: 'Token 图片', ready: true, price: tokenPrice }]
  const options = imageModelOptions(models, models[0].ref, 'ready', '', false)
  assert.equal(options[1].priceLabel, '¥0.65/次')
  assert.equal(options[2].priceLabel, '输入 ¥1/M\n输出 ¥5/M')
  const { taskModelSelectOptions } = logic('flowSelect')
  assert.equal(taskModelSelectOptions([{ ref: 'route-text:token', name: '文本模型' }], 'route-text:token')[0].priceLabel, undefined)
  assert.equal(taskModelSelectOptions([{ ref: 'route-text:token', name: '文本模型', price: tokenPrice }], 'route-text:token')[0].priceLabel, '输入 ¥1/M\n输出 ¥5/M')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'route-video:fixed' }
  const videoModels = [{ ref: 'route-video:fixed', model: 'seedance2.5 cheap', name: '视频单价', protocol: 'yihong-seedance', ready: true, price: { mode: 'per_request', min: '1', max: '1' } }, { ref: 'route-video:seconds', model: 'seedance2.5 super', name: '按秒视频', protocol: 'yihong-seedance', ready: true, price: { mode: 'per_second', min: '0.48', max: '0.48' } }]
  const choices = logic('useVideoEditor').videoEditorView(buildNodeViews(opts)[0], videoModels).modelChoices
  assert.equal(choices.find(item => item.value === videoModels[0].ref).priceLabel, '¥1/次')
  assert.equal(choices.find(item => item.value === videoModels[1].ref).priceLabel, '¥0.48/秒')
  videoModels[0].price = tokenPrice
  assert.equal(logic('useVideoEditor').videoEditorView(buildNodeViews(opts)[0], videoModels).modelChoices.find(item => item.value === videoModels[0].ref).priceLabel, '输入 ¥1/M\n输出 ¥5/M')
  const FlowSelect = load(resolve(root, 'src/pages/storyboard-flow/components/FlowSelect.tsx')).default
  const html = renderToString(React.createElement(FlowSelect, { 'aria-label': '生图模型', value: models[0].ref, options, kind: 'model', canvas: true, onChange() {} }))
  assert.match(html, /class="price"[^>]*>¥0\.65\/次<\/span>/)
  assert.match(html, /class="price"[^>]*title="本站售价（M = 100万 Token）[^>]*>输入 ¥1\/M\n输出 ¥5\/M<\/span>/)
  assert.doesNotMatch(html.match(/<button[^>]*role="combobox".*?<\/button>/s)?.[0] ?? '', /¥/)
})

test('易红 Muse 离散时长、固定 Max 时长与后台能力一致', () => {
  const { videoParameterError, changeVideoMode, videoReferenceLimits } = logic('videoModes')
  const { fillVideoDefaults } = logic('videoDefaults')
  const { videoNodeOptions } = logic('videoModels')
  const { useVideoDurationOptions } = logic('useVideoDurationOptions')
  const mode = {id:'text',name:'文生视频',workflow:'seedance-2.5-Muse',durationMin:5,durationMax:30,durationDefault:30,durationOptions:[5,10,15,30],resolutions:['720p'],aspectRatios:['16:9','9:16'],imageMin:0,imageMax:0,seed:false}
  const model = {ref:'route-video:seedance-2.5-Muse',model:'seedance-2.5-Muse',protocol:'yihong-seedance',ready:true,modes:[mode,{...mode,id:'omni',imageMax:9}],defaultMode:'text'}
  assert.equal(fillVideoDefaults({},model).durationSec,30)
  assert.equal(fillVideoDefaults({durationSec:20},model).durationSec,20)
  assert.match(videoParameterError(model,{durationSec:20}), /5 \/ 10 \/ 15 \/ 30/)
  assert.equal(videoParameterError(model,{durationSec:10}),'')
  const options = videoNodeOptions([model],model.ref,{durationSec:20}).durationOptions
  assert.deepEqual(options.filter(o=>!o.disabled).map(o=>Number(o.value)),[5,10,15,30])
  const slider = useVideoDurationOptions(options,20)
  assert.equal(slider.invalid,true)
  assert.deepEqual([0,1,2,3].map(i=>slider.fromSlider(String(i))),[5,10,15,30])
  assert.equal(changeVideoMode({durationSec:20,generateAudio:false,cameraMovement:'fixed'},mode).durationSec,0)
  assert.equal(changeVideoMode({generateAudio:false},mode).generateAudio,null)
  assert.equal(videoReferenceLimits(model).count,9)
  const max = {...model,model:'seedance-2.5-max',modes:[{...mode,durationOptions:undefined,durationMin:30,durationMax:30,cameraMovements:['auto','fixed']}]}
  assert.match(videoParameterError(max,{durationSec:15}), /30/)
  assert.equal(videoParameterError(max,{durationSec:30,cameraMovement:'fixed'}),'')
  const fixed = useVideoDurationOptions(videoNodeOptions([max],max.ref,{}).durationOptions,30)
  assert.equal(fixed.sliderMin,fixed.sliderMax)
  assert.equal(fixed.fromSlider('30'),30)
})

test('喵呜 mini 保留 15 秒和分辨率选项，Deal 限制 29 秒', () => {
  const { fillVideoDefaults } = logic('videoDefaults')
  const { videoParameterError, videoReferenceLimits } = logic('videoModes')
  const { videoNodeOptions } = logic('videoModels')
  const mode = {id:'text',name:'文生视频',workflow:'seedance-2.0-mini',durationMin:4,durationMax:15,durationDefault:5,resolutions:['480p','720p'],aspectRatios:['1:1','16:9','9:16','4:3','3:4'],imageMin:0,imageMax:0,seed:false}
  const model = {ref:'route-video:seedance-2.0-mini',model:'seedance-2.0-mini',protocol:'miaowu-seedance',ready:true,defaultMode:'text',modes:[mode,{...mode,id:'omni',imageMax:9,audioMax:3,videoMax:0}]}
  assert.equal(fillVideoDefaults({},model).resolution,'480p')
  assert.equal(fillVideoDefaults({},model).durationSec,5)
  assert.equal(videoParameterError(model,{durationSec:15,resolution:'720p'}),'')
  assert.notEqual(videoParameterError(model,{durationSec:16}),'')
  assert.notEqual(videoParameterError(model,{resolution:'1080p'}),'')
  assert.equal(videoReferenceLimits(model).count,9)
  assert.equal(videoNodeOptions([model],model.ref,{}).durationOptions.filter(o=>!o.disabled).length,12)
  const deal = {...model,model:'seedance-2.5-deal',modes:[{...mode,durationMax:29,resolutions:['720p']}]}
  assert.equal(videoParameterError(deal,{durationSec:29}),'')
  assert.notEqual(videoParameterError(deal,{durationSec:30}),'')
})

test('易红 Super 费用按请求时长展示，不伪造 Token 用量', () => {
  const { taskUsage } = logic('taskUsage')
  const view = taskUsage({pricingMode:'per_second',unitPrice:'0.38',durationSec:15,costSource:'configured_price',actualCost:'5.700000',settled:true})
  assert.equal(view.cost,'¥5.7')
  assert.match(view.title,/0.38 \/ 秒 × 15 秒/)
  assert.equal(view.tokens,'')
})

test('生成失败费用显示已退还或未扣费，退款未完成时不冒充到账', () => {
  const { taskUsage } = logic('taskUsage')
  const usage = { status: 'refunded', settled: true, actualCost: '0.000000', refundedCost: '1.234568', estimatedCost: '5', tokens: 123 }
  assert.equal(taskUsage(usage).cost, '已退还 ¥1.234568')
  assert.match(taskUsage(usage).title, /已退回余额/)
  assert.equal(taskUsage(usage).tokens, '123 token')
  assert.equal(taskUsage({ ...usage, status: 'not_billed', refundedCost: undefined }).cost, '未扣费')
  assert.equal(taskUsage({ ...usage, status: '退款待处理', actualCost: '1.234568', refundedCost: undefined }).cost, '退款待处理')
  assert.doesNotMatch(taskUsage({ ...usage, status: '退款待处理' }).title, /已退回/)
  assert.equal(taskUsage({ status: 'succeeded', settled: true, actualCost: '1.200000' }).cost, '¥1.2')
})

test('一键整理将两个子任务纵向对齐，父任务位于两者中间的左侧', () => {
  const { layoutWorkflow } = logic('workflowLayout')
  const nodes = [{ id: 'parent', x: 420, y: 900 }, { id: 'a', x: -50, y: 20 }, { id: 'b', x: 30, y: 80 }]
  const edges = [{ from: 'parent', to: 'a' }, { from: 'parent', to: 'b' }]
  const before = structuredClone({ nodes, edges })
  const { positions, cycle } = layoutWorkflow(nodes, edges)
  assert.equal(cycle, false)
  const [parent, a, b] = nodes.map((node) => positions.get(node.id))
  assert.equal(a.x, b.x)
  assert.ok(parent.x + 204 < a.x)
  assert.equal(parent.y, (a.y + b.y) / 2)
  assert.ok(b.y - a.y >= 240)
  assert.deepEqual({ nodes, edges }, before)
})

test('整理分支汇合图按最长路径分列，共享下游居中，接口重复连线不重复计算', () => {
  const { layoutWorkflow } = logic('workflowLayout')
  const nodes = ['root', 'a', 'b', 'merge', 'version'].map((id) => ({ id, x: 0, y: 0 }))
  const edges = [{ from: 'root', to: 'a' }, { from: 'root', to: 'b' }, { from: 'a', to: 'merge' }, { from: 'b', to: 'merge' }, { from: 'merge', to: 'version', kind: 'version' }, { from: 'root', to: 'merge' }]
  const result = layoutWorkflow(nodes, edges)
  const get = (id) => result.positions.get(id)
  assert.equal(result.positions.size, nodes.length)
  assert.equal(get('a').x, get('b').x)
  assert.equal(get('merge').y, (get('a').y + get('b').y) / 2)
  assert.equal(get('root').y, get('merge').y)
  for (const edge of edges) assert.ok(get(edge.from).x < get(edge.to).x)
  assert.deepEqual(layoutWorkflow(nodes, [...edges, { from: 'root', to: 'a', fromPort: 'p2' }, { from: 'absent', to: 'a' }]), result)
})

test('整理考虑图片高度和密集连接点，独立任务组不重叠，重复整理得到相同坐标', () => {
  const { layoutWorkflow, applyNodePositions } = logic('workflowLayout')
  const { nodeBounds } = logic('graph')
  const nodes = [
    { id: 'root', x: 10, y: 60, width: 204, height: 160 },
    { id: 'tall', x: 800, y: -120, width: 204, height: 711.125, outputPorts: [{ id: 'below', side: 'left', offset: 820 }] },
    { id: 'wide', x: 20, y: 300, width: 360, height: 58.5, inputPorts: [{ id: 'above', side: 'top', offset: -70 }] },
    { id: 'standalone', x: 20, y: 60, width: 204, height: 220 },
    { id: 'second', x: 20, y: 60, width: 204, height: 160 },
    { id: 'child', x: 20, y: 60, width: 204, height: 240 },
  ]
  const edges = [{ from: 'root', to: 'tall' }, { from: 'root', to: 'wide' }, { from: 'second', to: 'child' }]
  const result = layoutWorkflow(nodes, edges)
  const placed = applyNodePositions(nodes, result.positions)
  const boxes = placed.map(nodeBounds)
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j]
    assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${nodes[i].id} 与 ${nodes[j].id} 重叠`)
  }
  const centers = placed.map((node) => node.y + node.height / 2)
  assert.ok(Math.abs(centers[0] - (centers[1] + centers[2]) / 2) < 0.001)
  assert.ok(new Set([placed[0].x, placed[3].x, placed[4].x]).size > 1, '独立任务与流程紧凑分区，不再强制堆成同一列')
  assert.deepEqual(layoutWorkflow(placed, edges).positions, result.positions)
  assert.equal(applyNodePositions(placed, result.positions), placed)
})

test('空图可整理，环图停止布局；长链不依赖递归且所有坐标有限', () => {
  const { layoutWorkflow } = logic('workflowLayout')
  assert.deepEqual(layoutWorkflow([], []), { positions: new Map(), cycle: false })
  const nodes = Array.from({ length: 3000 }, (_, i) => ({ id: String(i), x: 0, y: 0 }))
  const edges = nodes.slice(1).map((node, i) => ({ from: String(i), to: node.id }))
  const before = performance.now()
  const result = layoutWorkflow(nodes, edges)
  assert.equal(result.positions.size, nodes.length)
  assert.equal(result.cycle, false)
  for (const position of result.positions.values()) assert.ok(Number.isFinite(position.x) && Number.isFinite(position.y))
  assert.equal(new Set([...result.positions.values()].map((position) => position.y)).size, 1)
  assert.ok(performance.now() - before < 3000, '3000 节点整理不应长时间阻塞')
  assert.deepEqual(layoutWorkflow(nodes, [...edges, { from: '2999', to: '0' }]), { positions: new Map(), cycle: true })
  assert.equal(layoutWorkflow([nodes[0]], [{ from: '0', to: '0' }]).cycle, true)
})

test('整理与撤销仅应用坐标，保留后续编辑内容、附件以及新增任务', () => {
  const { applyNodePositions } = logic('workflowLayout')
  const nodes = [{ id: 'a', x: 1, y: 2, input: '整理后修改的提示词', attachments: [{ assetId: 'image' }] }, { id: 'new', x: 80, y: 90, input: '新增任务' }]
  const result = applyNodePositions(nodes, new Map([['a', { x: 500, y: -200 }]]))
  assert.deepEqual(result[0], { ...nodes[0], x: 500, y: -200 })
  assert.equal(result[0].attachments, nodes[0].attachments)
  assert.equal(result[1], nodes[1])
  assert.equal(nodes[0].x, 1)
})

test('持久选区命中内部空白、跟随选中节点位移并忽略删除的节点', () => {
  const { selectionBounds, pointInSelection } = logic('canvasSelection')
  const boxes = new Map([['a', { x: 10, y: 20, width: 100, height: 80 }], ['b', { x: 300, y: 40, width: 100, height: 160 }]])
  const ids = new Set(['a', 'b', 'deleted'])
  const rect = selectionBounds(ids, id => boxes.get(id))
  assert.deepEqual(rect, { left: 10, top: 20, right: 400, bottom: 200 })
  assert.equal(pointInSelection(rect, { x: 200, y: 100 }), true, '节点间空白属于整个选区')
  assert.equal(pointInSelection(rect, { x: 401, y: 100 }), false)
  boxes.set('b', { ...boxes.get('b'), x: 360 })
  assert.equal(selectionBounds(ids, id => boxes.get(id)).right, 460)
  assert.equal(selectionBounds([], id => boxes.get(id)), null)
  assert.equal(pointInSelection(null, { x: 0, y: 0 }), false)
})

test('Ctrl/Cmd 框选只命中相交任务，按画布迭代顺序返回并忽略缺失几何', () => {
  const { selectNodesInRect } = logic('canvasSelection')
  const boxes = new Map([
    ['first', { x: 0, y: 0, width: 100, height: 80 }],
    ['edge', { x: 100, y: 0, width: 40, height: 40 }],
    ['second', { x: 160, y: 40, width: 100, height: 80 }],
  ])
  const hit = selectNodesInRect(['first', 'missing', 'edge', 'second'], (id) => boxes.get(id), {
    left: 20, top: 20, right: 100, bottom: 100,
  })
  // 与框选边界仅接触的节点不算命中；缺少当前几何的节点也不能进入选择集。
  assert.deepEqual([...hit], ['first'])
  assert.equal(hit.has('missing'), false)
})

test('Ctrl/Cmd 点选切换不修改原集合，并保留已有单选锚点', () => {
  const { toggleCtrlSelection } = logic('canvasSelection')
  const original = new Set(['second'])
  const added = toggleCtrlSelection(original, 'third')
  assert.deepEqual([...original], ['second'])
  assert.deepEqual([...added], ['second', 'third'])

  const removed = toggleCtrlSelection(added, 'second')
  assert.deepEqual([...removed], ['third'])
  // 从普通单选进入多选时，旧的 selected 节点也保留；再次点同一节点可取消它。
  assert.deepEqual([...toggleCtrlSelection(new Set(), 'second', 'first')], ['first', 'second'])
  assert.deepEqual([...toggleCtrlSelection(new Set(), 'first', 'first')], [])
})

test('选中组拖动只平移组内节点，保持顺序、元数据和未选节点引用', () => {
  const { translateSelectedNodes } = logic('canvasSelection')
  const nodes = [
    { id: 'a', x: 10, y: 20, title: 'A' },
    { id: 'b', x: -5, y: 40, title: 'B' },
    { id: 'outside', x: 300, y: 400, title: 'outside' },
  ]
  const moved = translateSelectedNodes(nodes, new Set(['b', 'a']), 17, -9)
  assert.deepEqual(moved.map(({ id, x, y }) => ({ id, x, y })), [
    { id: 'a', x: 27, y: 11 },
    { id: 'b', x: 12, y: 31 },
    { id: 'outside', x: 300, y: 400 },
  ])
  assert.equal(moved[2], nodes[2])
  assert.deepEqual(nodes.map(({ id, x, y }) => ({ id, x, y })), [
    { id: 'a', x: 10, y: 20 },
    { id: 'b', x: -5, y: 40 },
    { id: 'outside', x: 300, y: 400 },
  ])
  assert.deepEqual(translateSelectedNodes(nodes, new Set(['a']), 0, 0), nodes)
})

test('顶部工具栏提供整理按钮，加载中或空画布禁用，运行中仍可整理位置', () => {
  const TopBar = load(resolve(root, 'src/pages/storyboard-flow/components/FlowTopBar.tsx')).default
  const calls = []
  for (const [loaded, nodeViews, disabled] of [[false, [{}], true], [true, [], true], [true, [{}], false]]) {
    const button = elements(TopBar({ flow: { loaded, nodeViews, runStatus: 'running', arrangeNodes: () => calls.push('arrange') } })).find((item) => item.type === 'button' && elementText(item).trim() === '整理')
    assert.equal(button.props.disabled, disabled)
    if (!disabled) button.props.onClick()
  }
  assert.deepEqual(calls, ['arrange'])
})

test('拖拽可同时对齐水平和垂直中心线，辅助线跨越关联卡片且不修改其他节点', () => {
  const { alignNode, alignmentGuidePath } = logic('nodeAlignment')
  const moving = { x: 404, y: 303, width: 200, height: 100 }
  const targets = [{ x: 100, y: 300, width: 200, height: 100 }, { x: 400, y: 10, width: 200, height: 100 }]
  const before = structuredClone({ moving, targets })
  const aligned = alignNode(moving, targets, 1)
  assert.deepEqual(aligned.position, { x: 400, y: 300 })
  assert.deepEqual(aligned.guides, [{ axis: 'x', position: 500, start: -6, end: 416 }, { axis: 'y', position: 350, start: 84, end: 616 }])
  assert.deepEqual(aligned.guides.map(alignmentGuidePath), ['M500 -6 V416', 'M84 350 H616'])
  assert.deepEqual({ moving, targets }, before)
})

test('不同尺寸节点支持边缘与中心对齐，使用图片实际高度，未对齐时没有辅助线', () => {
  const { alignNode } = logic('nodeAlignment')
  const target = { x: 100, y: 100, width: 200, height: 120.5 }
  assert.equal(alignNode({ x: 97, y: 500, width: 300, height: 200 }, [target], 1).position.x, 100)
  const centered = alignNode({ x: 500, y: 108, width: 200, height: 100 }, [target], 1)
  assert.equal(centered.position.y, 110.25)
  assert.equal(centered.guides[0].position, 160.25)
  const free = { x: -381, y: -455, width: 300, height: 200 }
  assert.deepEqual(alignNode(free, [target], 1), { position: { x: free.x, y: free.y }, guides: [] })
  assert.deepEqual(alignNode(free, [], 1).guides, [])
})

test('吸附阈值在所有缩放下保持屏幕 6px，超过范围立即自由拖动', () => {
  const { alignNode } = logic('nodeAlignment')
  const target = { x: -200, y: -400, width: 4000, height: 160 }
  for (const zoom of [0.1, 0.5, 1, 1.6, 4, 8]) {
    const near = { x: target.x + 5 / zoom, y: 10000, width: 4000, height: 160 }
    assert.equal(alignNode(near, [target], zoom).position.x, target.x)
    assert.equal(alignNode(near, [target], zoom).guides.length, 1)
    const far = { ...near, x: target.x + 7 / zoom }
    assert.deepEqual(alignNode(far, [target], zoom), { position: { x: far.x, y: far.y }, guides: [] })
  }
})

test('辅助线选择最近目标，多个同线任务合并为一条，中心优先避免三条线叠加', () => {
  const { alignNode } = logic('nodeAlignment')
  const moving = { x: 103, y: 500 }
  const targets = [{ x: 99, y: 100 }, { x: 101, y: -300 }, { x: 101, y: 800 }]
  const result = alignNode(moving, targets, 1)
  assert.equal(result.position.x, 101)
  assert.deepEqual(result.guides, [{ axis: 'x', position: 203, start: -316, end: 976 }])
})

function mockMediaClipboard(t, options = {}) {
  const writes = []
  const globals = {
    navigator: { clipboard: { write: async (items) => { if (options.reject) throw new Error('clipboard denied'); writes.push(items[0].data) } } },
    ClipboardItem: class { static supports(type) { return ['image/png', 'text/html', 'text/plain'].includes(type) } constructor(data) { this.data = data } },
    FileReader: class { readAsDataURL(blob) { void blob.arrayBuffer().then((data) => { this.result = `data:${blob.type};base64,${Buffer.from(data).toString('base64')}`; this.onload() }) } },
    fetch: async () => new Response(options.content || 'original bytes', { headers: { 'content-type': options.mime || 'image/png' } }),
    createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
    document: { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: (callback) => callback(new Blob(['PNG preview'], { type: 'image/png' })) }) },
  }
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] })
  }
  return writes
}

test('媒体复制携带真实文件名、原始 JPEG 字节，PNG 只作为通用预览', async (t) => {
  const writes = mockMediaClipboard(t, { mime: 'image/jpeg', content: 'original JPEG bytes' })
  const { copyMediaToSystemClipboard } = load(resolve(root, 'src/utils/clipboard.ts'))
  const name = '林 青 &「原始图」.JPEG'
  assert.equal(await copyMediaToSystemClipboard('/original', 'image/jpeg', name), true)
  assert.equal(writes.length, 1)
  assert.equal(await writes[0]['text/plain'].text(), name)
  assert.equal(await writes[0]['image/png'].text(), 'PNG preview')
  const html = await writes[0]['text/html'].text()
  assert.match(html, /data-mojian-file="1"/)
  assert.match(html, /data-filename="林 青 &amp;「原始图」\.JPEG"/)
  assert.ok(html.includes(`data:image/jpeg;base64,${Buffer.from('original JPEG bytes').toString('base64')}`))
})

test('音频和批量角色卡复制保留原名，形象备注不替代文件名', async (t) => {
  const writes = mockMediaClipboard(t, { mime: 'audio/wav', content: 'original audio' })
  const { copyMediaToSystemClipboard, copyCharacterCardsToClipboard } = load(resolve(root, 'src/utils/clipboard.ts'))
  assert.equal(await copyMediaToSystemClipboard('/original', 'audio/wav', '对白 原声.wav'), true)
  assert.match(await writes[0]['text/html'].text(), /data-filename="对白 原声.wav"/)
  assert.match(await writes[0]['text/html'].text(), /data:audio\/wav;base64,/)
  await copyCharacterCardsToClipboard([{ kindLabel: '人物', name: '角色名', aliases: [], description: '', relations: [], media: [{ name: '原文件.png', kind: 'img', url: '/original', note: '不同的形象名', isPrimary: true }] }])
  const html = await writes[1]['text/html'].text()
  assert.match(html, /data-mojian-file="1"/)
  assert.match(html, /data-filename="原文件.png"/)
  assert.doesNotMatch(html, /data-filename="不同的形象名/)
})

test('剪贴板写入失败不会报告复制成功，也不留下仅含无名图片的回落', async (t) => {
  const writes = mockMediaClipboard(t, { reject: true })
  const { copyMediaToSystemClipboard } = load(resolve(root, 'src/utils/clipboard.ts'))
  assert.equal(await copyMediaToSystemClipboard('/original', 'image/png', '原文件.png'), false)
  assert.equal(writes.length, 0)
})

test('本地重复粘贴同名同内容文件复用原文件，新批次重复图片也只写入一次', async () => {
  const { prepareFileCopies } = load(resolve(root, 'src/utils/fileCopies.ts'))
  const original = new File(['original'], '原文件.JPEG', { type: 'image/jpeg' })
  const fresh = new File(['new'], '新图片.png', { type: 'image/png' })
  const result = await prepareFileCopies([original, fresh, fresh, original], async (name) => name === original.name ? original : null)
  assert.deepEqual(result.names, [original.name, fresh.name, fresh.name, original.name])
  assert.deepEqual(result.writes, [fresh])
})

test('本地同名不同内容防覆盖，分块末尾不同也不能误判为同一文件，读取失败停止复制', async () => {
  const { prepareFileCopies } = load(resolve(root, 'src/utils/fileCopies.ts'))
  const prefix = new Uint8Array(1024 * 1024)
  const existing = new File([prefix, 'a'], '原文件.wav', { type: 'audio/wav' })
  const incoming = new File([prefix, 'b'], existing.name, { type: existing.type, lastModified: 123 })
  const result = await prepareFileCopies([incoming], async (name) => name === existing.name ? existing : null)
  assert.deepEqual(result.names, ['原文件 (2).wav'])
  assert.equal(result.writes[0].lastModified, 123)
  assert.equal(await result.writes[0].slice(-1).text(), 'b')
  assert.equal(await existing.slice(-1).text(), 'a')
  await assert.rejects(prepareFileCopies([incoming], async () => { throw new Error('读取权限失效') }), /读取权限失效/)
})

test('图片粘贴从剪贴板 items 或 files 读取，保留原名且不重复上传', () => {
  const { clipboardImageFiles } = logic('clipboardImages')
  const photo = new File(['image'], '人物 正面.png', { type: 'image/png' })
  const audio = new File(['audio'], '对白.mp3', { type: 'audio/mpeg' })
  const imageItem = { kind: 'file', type: photo.type, getAsFile: () => photo }
  assert.deepEqual(clipboardImageFiles({ items: [imageItem], files: [photo] }), [photo])
  assert.deepEqual(clipboardImageFiles({ items: [imageItem], files: [] }), [photo])
  assert.deepEqual(clipboardImageFiles({ items: [], files: [audio, photo] }), [photo])
  assert.deepEqual(clipboardImageFiles({ items: [{ kind: 'string', type: 'text/html' }], files: [] }), [])
  assert.deepEqual(clipboardImageFiles({ items: [{ kind: 'file', type: 'image/png', getAsFile: () => null }], files: [photo] }), [photo])
  assert.equal(clipboardImageFiles({ items: [], files: [photo] })[0], photo)
})

test('无名称截图获得可保存的图片名，图片数据与 MIME 保持不变', async () => {
  const { clipboardImageFiles } = logic('clipboardImages')
  const source = new File(['screenshot'], '', { type: 'image/jpeg', lastModified: 123 })
  const [named] = clipboardImageFiles({ items: [], files: [source] })
  assert.match(named.name, /^粘贴图片-\d+-1\.jpg$/)
  assert.equal(named.type, source.type)
  assert.equal(named.lastModified, 123)
  assert.equal(await named.text(), await source.text())
})

test('视频连线输入可独立编辑，长正文和清空均不污染上游或兄弟任务', () => {
  const { assembleEffectiveInput } = logic('nodeViews')
  const { editableInputPatch } = logic('taskInput')
  const opts = fixture(3)
  opts.nodes[1].role = 'video'; opts.nodes[2].role = 'video'
  opts.instrNodeId = 'n1'
  opts.upstreamIdsByNode.set('n2', ['n0'])
  const before = structuredClone({ nodes: opts.nodes, states: opts.runStates })
  for (const text of ['  修改镜头\n' + '完整正文\n'.repeat(2000) + '末尾\n', '', ' \n ']) {
    const edited = { ...opts.nodes[1], ...editableInputPatch(opts.nodes[1], true, text) }
    opts.nodes[1] = edited; opts.nodeById.set('n1', edited)
    const view = buildNodeViews(opts)[1]
    assert.equal(view.inputContent, text)
    assert.equal(view.inputReadOnly, false)
    assert.equal(view.inputOverridden, true)
    assert.equal(view.hasUpstreamInput, true)
    assert.equal(view.inputMode, 'override')
    assert.equal(assembleEffectiveInput(edited, opts.nodeById, opts.upstreamIdsByNode, opts.runStates), text)
    assert.equal(assembleEffectiveInput(opts.nodes[2], opts.nodeById, opts.upstreamIdsByNode, opts.runStates), before.states.n0.output)
    assert.deepEqual(opts.nodes[0], before.nodes[0]); assert.deepEqual(opts.nodes[2], before.nodes[2])
    assert.deepEqual(opts.runStates, before.states)
    const detached = { ...edited, ...editableInputPatch(edited, false, '断开后继续编辑') }
    assert.equal(assembleEffectiveInput(detached, opts.nodeById, new Map(), opts.runStates), '断开后继续编辑')
  }
  for (const role of ['input', 'output', 'image']) {
    const ordinary = { ...opts.nodes[1], role }
    assert.equal(editableInputPatch(ordinary, true, '禁止更改'), null)
    assert.equal(assembleEffectiveInput(ordinary, opts.nodeById, opts.upstreamIdsByNode, opts.runStates), before.states.n0.output)
  }
  for (const role of ['work', 'universal', undefined]) {
    const ordinary = { ...opts.nodes[1], role }
    const patch = editableInputPatch(ordinary, true, '本块补充正文')
    assert.deepEqual(patch, { input: '本块补充正文', instr: '', inputMode: 'override' })
  }
})

test('视频恢复上游和完整输入加载互相独立，不用摘要覆盖自定义正文', () => {
  const opts = fixture(2)
  opts.nodes[1].role = 'video'; opts.instrNodeId = 'n1'
  opts.runStates.n0.outputTruncated = true
  assert.equal(buildNodeViews(opts)[1].inputLoading, true)
  assert.equal(buildNodeViews(opts)[1].inputContent, '')
  opts.nodes[1].videoInputOverride = '已保存的完整编辑内容'
  assert.equal(buildNodeViews(opts)[1].inputLoading, false)
  assert.equal(buildNodeViews(opts)[1].inputContent, '已保存的完整编辑内容')
  opts.nodes[1].videoInputOverride = undefined
  assert.equal(buildNodeViews(opts)[1].inputLoading, true)
  opts.runStates.n0 = { ...opts.runStates.n0, output: '最新上游原文\n', outputTruncated: false }
  assert.equal(buildNodeViews(opts)[1].inputContent, '最新上游原文\n')
  assert.equal(buildNodeViews(opts)[1].inputOverridden, false)
  assert.equal(buildNodeViews(opts)[1].inputMode, 'auto')
  opts.nodes[1].videoInputOverride = null
  assert.equal(buildNodeViews(opts)[1].inputContent, '最新上游原文\n')
})

test('视频新版本保存本块有效输入，显式清空也不会被旧输入覆盖', () => {
  const { createVideoVersion } = logic('videoVersions')
  const { editableInputPatch } = logic('taskInput')
  const { assembleEffectiveInput } = logic('nodeViews')
  const opts = fixture(2)
  opts.nodes[1].role = 'video'
  const edges = [{ from: 'n0', to: 'n1' }]
  opts.runStates.n0.outputTruncated = true
  for (const input of ['修改后的长提示词'.repeat(2000) + '结尾', '']) {
    opts.nodes[1].videoInputOverride = input
    const copy = createVideoVersion(opts.nodes, edges, 'n1', 'version', new Map(), opts.runStates)
    assert.equal(copy.node.input, input)
    assert.equal(copy.node.videoInputOverride, undefined)
    assert.equal(opts.nodes[1].videoInputOverride, input)
    const edited = { ...copy.node, ...editableInputPatch(copy.node, false, '新版本继续编辑') }
    assert.equal(assembleEffectiveInput(edited, new Map(), new Map(), {}), '新版本继续编辑')
  }
})

test('视频输入显示可编辑来源、本块生效说明与恢复入口', () => {
  const Composer = load(resolve(root, 'src/pages/storyboard-flow/components/VideoInputComposer.tsx')).default
  const opts = fixture(2)
  opts.nodes[1].role = 'video'; opts.instrNodeId = 'n1'
  const flow = { imageEdges: [], nodes: [], videoReferencesFor: () => [], videoModels: [] }
  const render = () => renderToString(React.createElement(Composer, { node: buildNodeViews(opts)[1], flow }))
  const inherited = render()
  assert.match(inherited, /来自上游 · 可编辑/)
  assert.match(inherited, /修改仅用于当前视频，不影响上游或其他任务/)
  assert.doesNotMatch(inherited, /readonly=""|恢复上游输入/i)
  opts.nodes[1].videoInputOverride = '新镜头'
  const edited = render()
  assert.match(edited, /当前视频自定义/)
  assert.match(edited, /恢复上游输入/)
  assert.match(edited, />新镜头<\/div>/)
  assert.doesNotMatch(edited, /readonly=""/i)
})

test('运行历史格式化本地时间、当前记录和全部终态，保留接口顺序与索引', () => {
  const { buildRunHistoryViews } = logic('runHistory')
  const startedAt = '2026-09-07T08:30:05+08:00'
  const rows = ['done', 'failed', 'stopped', 'running', 'queued', 'idle', 'future'].map((status, i) => ({ id: 'run-' + i, status, startedAt, nodeCount: i }))
  const views = buildRunHistoryViews(rows, 'run-1')
  assert.deepEqual(views.map((view) => view.id), rows.map((row) => row.id))
  assert.deepEqual(views.map((view) => view.index), [0, 1, 2, 3, 4, 5, 6])
  assert.equal(views[1].current, true)
  assert.equal(views.filter((view) => view.current).length, 1)
  assert.deepEqual(views.map((view) => view.statusText), ['已完成', '失败', '已停止', '运行中', '排队中', '未运行', '未知状态'])
  assert.deepEqual(views.map((view) => view.tone), ['success', 'error', 'neutral', 'pending', 'pending', 'neutral', 'neutral'])
  assert.equal(views[0].time, new Date(startedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))
  assert.equal(views[0].dateTime, '2026-09-07T00:30:05.000Z')
  const invalid = buildRunHistoryViews([{ id: 'bad', status: 'done', startedAt: '', nodeCount: -1 }], '')[0]
  assert.equal(invalid.fullTime, '时间未知')
  assert.equal(invalid.dateTime, undefined)
  assert.equal(invalid.nodeCount, 0)
})

test('运行历史面板提供紧凑记录、空态、加载、错误和只读查看入口', () => {
  const Panel = load(resolve(root, 'src/pages/storyboard-flow/components/RunHistoryPanel.tsx')).default
  const items = logic('runHistory').buildRunHistoryViews([{ id: 'r', status: 'done', startedAt: '2026-09-07T08:30:00+08:00', nodeCount: 4 }], 'r')
  const seen = []
  const props = { items, loading: false, error: '', openingId: '', running: false, onRefresh: () => seen.push('refresh'), onView: (i) => seen.push(i) }
  const render = (patch) => renderToString(React.createElement(Panel, { ...props, ...patch }))
  const html = render({})
  assert.match(html, /aria-label="运行记录列表"/)
  assert.match(html, /aria-current="true"/)
  assert.match(html, /当前查看/)
  assert.match(html, /查看日志/)
  assert.match(html, /4 个任务/)
  assert.doesNotMatch(html, /重新运行|重新生成|<input|<textarea/)
  const empty = render({ items: [] })
  assert.match(empty, /还没有运行记录/)
  assert.doesNotMatch(empty, /aria-label="运行记录列表"/)
  const loading = render({ items: [], loading: true })
  assert.match(loading, /正在读取运行记录/)
  assert.doesNotMatch(loading, /还没有运行记录/)
  assert.match(render({ items: [], error: '读取失败' }), /role="alert"/)
  const pending = render({ openingId: 'r' })
  assert.match(pending, /载入中/)
  assert.match(pending, /aria-current="true" aria-busy="true" disabled=""/)
  assert.match(render({ running: true }), /aria-current="true" aria-busy="false" disabled=""/)
  const buttons = elements(Panel(props)).filter((el) => el.type === 'button')
  buttons[0].props.onClick()
  buttons[1].props.onClick()
  assert.deepEqual(seen, ['refresh', 0])
})

test('全部任务块不再提供添加连接点入口，移除底部统计及操作按钮', () => {
  const NodeCard = load(resolve(root, 'src/pages/storyboard-flow/components/NodeCard.tsx')).default
  const opts = fixture(1)
  for (const role of ['input', 'output', 'work', 'universal', 'image', 'video', undefined]) {
    opts.nodes[0].role = role
    const html = renderToString(React.createElement(NodeCard, { node: buildNodeViews(opts)[0], actions: { nodeElRef: () => () => {} }, compact: false }))
    assert.doesNotMatch(html, /添加连接点|data-port-adder|class="foot"|class="stats"|仅运行当前任务块|重跑当前及下游任务|打开任务编辑器|删除节点/)
    assert.doesNotMatch(html, /role="menu"/)
    assert.equal((html.match(/aria-expanded="false"/g) ?? []).length, 0)
  }
  const css = readFileSync(resolve(root, 'src/pages/storyboard-flow/styles/canvas.module.css'), 'utf8')
  assert.doesNotMatch(css, /\.foot(?:\s|Btn|Btns)/)
})

test('AI 助手独立选择模型，优先保留选择且不修改模型列表', () => {
  const { preferredAssistModel, assistModelNotice } = logic('assistModels')
  const models = [{ ref: 'mock', source: 'builtin', name: '内置模拟' }, { ref: 'user:own', source: 'user', name: '我的模型' }, { ref: 'platform:test:a', source: 'platform', name: '模型 A' }]
  assert.equal(preferredAssistModel(models, ''), 'platform:test:a')
  assert.equal(preferredAssistModel(models, 'user:own'), 'user:own')
  assert.equal(preferredAssistModel(models, 'mock'), 'mock')
  assert.equal(preferredAssistModel(models, 'deleted'), 'platform:test:a')
  assert.equal(preferredAssistModel(models.slice(0, 2), ''), 'user:own')
  assert.equal(preferredAssistModel([], ''), '')
  assert.equal(models[0].ref, 'mock')
  assert.match(assistModelNotice(), /不可用/)
  assert.match(assistModelNotice(models[0]), /不会调用真实 AI/)
  assert.match(assistModelNotice(models[2]), /无需在这里填写/)
})

test('AI 润色弹窗内选择模型，处理加载、失效模型、错误及模型管理覆盖层', () => {
  const Dialog = load(resolve(root, 'src/pages/storyboard-flow/components/AiPromptDialog.tsx')).default
  const flow = { aiDialog: { mode: 'polish', model: 'user:b', loading: false, result: null }, models: [{ ref: 'user:a', name: '模型 A' }, { ref: 'user:b', name: '模型 B' }], aiModelAvailable: true, aiModelNotice: '已保存的配置', aiNode: { title: '输入' }, aiNodeInput: '原文', aiPrompt: '' }
  const render = (patch) => renderToString(React.createElement(Dialog, { flow: { ...flow, ...patch } }))
  const html = render({})
  assert.match(html, /aria-label="AI 使用模型"/)
  assert.match(html, /value="user:b" selected=""/)
  assert.match(html, /管理模型/)
  assert.doesNotMatch(html, /type="password"/)
  assert.equal(render({ modelDlgOpen: true }), '')
  const pending = render({ aiDialog: { ...flow.aiDialog, loading: true } })
  assert.match(pending, /<select[^>]*disabled=""/)
  assert.match(pending, /<textarea[^>]*disabled=""/)
  assert.match(pending, /role="status"/)
  const unavailable = render({ aiModelAvailable: false, models: [] })
  assert.match(unavailable, /请选择模型/)
  assert.match(unavailable, /<button[^>]*disabled=""[^>]*>生成<\/button>/)
  assert.match(render({ aiDialog: { ...flow.aiDialog, error: '模型配置不存在' } }), /role="alert">模型配置不存在/)
})

test('画布顶部保留保存和停止，移除整张工作流运行入口', () => {
  const TopBar = load(resolve(root, 'src/pages/storyboard-flow/components/FlowTopBar.tsx')).default
  const html = renderToString(React.createElement(TopBar, { flow: { workflowChoices: logic('flowSelect').workflowSelectOptions([]), wfId: '', wfName: '', runStatus: 'idle' } }))
  assert.doesNotMatch(html, /配置可用的 AI 模型|>模型</)
  assert.doesNotMatch(html, /运行工作流/)
  assert.match(html, /保存/)
})

test('视频三模式完整参数、模式切换与参考图边界', () => {
  const { H3_MODES, currentVideoMode, changeVideoMode, videoParameterError, videoReferenceError, collectVideoReferences, referenceFileError } = logic('videoModes')
  const model = { protocol: 'autodl-minimax-h3', model: 'minimax_h3_lightx2v_no_pic' }
  assert.deepEqual(H3_MODES.map((m) => m.name), ['文生视频', '全能参考', '首尾帧'])
  assert.equal(currentVideoMode(model, { mode: 'omni' }).imageMax, 9)
  assert.equal(currentVideoMode({ ...model, model: 'minimax_h3_lightx2v' }, {}).id, 'frames')
  const omni = H3_MODES[1], frames = H3_MODES[2]
  const params = { mode: 'omni', durationSec: 10, resolution: '1080p', aspectRatio: '1:1', seed: 999999999999999 }
  assert.equal(videoParameterError(model, params), '')
  assert.match(videoParameterError(model, { ...params, durationSec: 11 }), /1～10/)
  assert.match(videoParameterError(model, { ...params, seed: 1000000000000000 }), /种子/)
  assert.match(videoParameterError(model, { ...params, seed: 1.5 }), /种子/)
  assert.equal(changeVideoMode(params, frames).seed, null)
  assert.equal(changeVideoMode(params, frames).resolution, '')
  assert.equal(params.resolution, '1080p')
  const refs = Array.from({ length: 9 }, (_, i) => ({ assetId: String(i), name: '图' + i, kind: 'img' }))
  assert.equal(videoReferenceError(omni, params, refs), '')
  assert.match(videoReferenceError(omni, params, [...refs, { assetId: '10' }]), /1～9/)
  assert.match(videoReferenceError(omni, params, []), /1～9/)
  assert.equal(videoReferenceError(frames, { firstFrameAssetId: '8', lastFrameAssetId: '0' }, refs), '')
  assert.match(videoReferenceError(frames, { firstFrameAssetId: '8', lastFrameAssetId: 'missing' }, refs), /首帧和尾帧/)
  const nodes = [{ id: 'v', attachments: refs.slice(0, 2) }, { id: 'up', title: '上游', attachments: refs }]
  const collected = collectVideoReferences('v', nodes, [{ from: 'up', to: 'v' }, { from: 'up', to: 'v' }])
  assert.equal(collected.length, 9)
  assert.equal(collected[2].own, false)
  assert.equal(collected[0].assetId, '0')
  assert.equal(referenceFileError([{ type: 'image/png', size: 1024 }]), '')
  assert.match(referenceFileError([{ type: 'image/gif', size: 1024 }]), /JPG/)
  assert.match(referenceFileError([{ type: 'image/png', size: 6 * 1024 * 1024 }]), /5MB/)
})

test('图片原名展示保留稳定资产 ID，同名与重排都不串引用', () => {
  const { refTextToHtml } = logic('refInput')
  const { videoInputMetas } = logic('videoInputReferences')
  const refs = [
    { assetId: 'a', name: '角色 原图.png', kind: 'img', thumb: '/a', source: '已上传', own: true },
    { assetId: 'b', name: '角色 原图.png', kind: 'img', thumb: '/b', source: '上游', own: false },
  ]
  const text = '使用{{参考图:a}}与{{参考图:b}}，保留{{参考图:missing}}'
  const html = refTextToHtml(text, videoInputMetas(refs, refs))
  assert.equal((html.match(/class="ref-name">角色 原图.png/g) ?? []).length, 2)
  assert.match(html, /data-token="\{\{参考图:a\}\}" data-thumb="\/a"/)
  assert.match(html, /data-token="\{\{参考图:b\}\}" data-thumb="\/b"/)
  assert.match(html, /\{\{参考图:missing\}\}/)
  assert.doesNotMatch(html, /@图片[12]/)
  assert.equal(refTextToHtml(text, videoInputMetas([...refs].reverse(), refs)), html)
})

test('连线图片引用显示当前任务标题，旧记号和版本资产身份保持不变', () => {
  const { collectImageReferences } = logic('imageReferences')
  const { collectVideoReferences } = logic('videoModes')
  const { videoInputMetas, videoInputReferences } = logic('videoInputReferences')
  const { refTextToHtml } = logic('refInput')
  const { videoPromptVisibleText } = logic('useVideoPromptCount')
  const { referenceStackItems } = logic('useVideoReferenceStack')
  const { composerMedia } = logic('composerMedia')
  const old = { assetId: 'old', kind: 'img', name: '图片（12）.png' }
  const selected = { assetId: 'selected', kind: 'img', name: '图片（13）.png' }
  const source = featureNode('source', { role: 'image', title: '人物 孟文景', attachments: [old], imageCurrentId: 'current', imageHistory: [{ id: 'old', attachment: old }, { id: 'current', attachment: selected }] })
  const image = featureNode('target', { role: 'image' })
  const edges = [{ from: source.id, to: image.id }]
  const before = structuredClone(source)
  const token = '{{图片:source:图片（12）.png}}'
  for (const collect of [() => collectImageReferences(image, [source, image], edges), () => collectVideoReferences(image.id, [source, image], edges)]) {
    const refs = collect(), metas = videoInputMetas(refs, [])
    assert.equal(refs[0].assetId, selected.assetId)
    assert.equal(refs[0].name, selected.name)
    assert.equal(refs[0].displayName, source.title)
    assert.equal(videoInputReferences(refs, [])[0].token, '{{图片:source:图片（13）.png}}')
    assert.equal(videoInputReferences(refs, [])[0].name, source.title)
    const html = refTextToHtml(token, metas)
    assert.match(html, /class="ref-name">人物 孟文景/)
    assert.ok(html.includes(`data-token="${token}"`))
    assert.match(html, /data-thumb="\/asset\/selected\/preview\?size=512"/)
    assert.equal(videoPromptVisibleText(token, metas), source.title)
    assert.equal(referenceStackItems(refs)[0].ref.name, source.title)
    assert.equal(composerMedia(image.id, [source, image], edges, refs, 'all').items[0].name, source.title)
    assert.equal(refs[0].name, selected.name)
    const renamed = refs.map(ref => ({ ...ref, displayName: '人物 孟文景 <新版> {{不进入记号}}' }))
    const renamedHtml = refTextToHtml(token, videoInputMetas(renamed, []))
    assert.match(renamedHtml, /人物 孟文景 &lt;新版&gt; \{\{不进入记号\}\}/)
    assert.ok(renamedHtml.includes(`data-token="${token}"`))
    assert.equal(videoInputReferences(renamed, [])[0].token, '{{图片:source:图片（13）.png}}')
  }
  assert.deepEqual(source, before)
})

test('连线标题不会覆盖本任务文件名、多图附件或同名节点的引用身份', () => {
  const { collectImageReferences } = logic('imageReferences')
  const { videoInputMetas, videoInputReferences } = logic('videoInputReferences')
  const { refTextToHtml } = logic('refInput')
  const own = { assetId: 'own', name: '原始附件.png', kind: 'img' }
  const a = { assetId: 'a', name: '同名.png', kind: 'img' }, b = { ...a, assetId: 'b' }
  const target = featureNode('target', { role: 'image', image: { references: [own] } })
  const sourceA = featureNode('a', { role: 'image', title: '人物 同名', attachments: [a] })
  const sourceB = featureNode('b', { role: 'image', title: '人物 同名', attachments: [b] })
  const text = featureNode('text', { role: 'work', title: '文字任务', attachments: [{ assetId: 't1', name: '第一张.png', kind: 'img' }, { assetId: 't2', name: '第二张.png', kind: 'img' }] })
  const sameAsset = featureNode('own-source', { role: 'image', title: '不替换上传文件名', attachments: [own] })
  const nodes = [target, sourceA, sourceB, text, sameAsset], edges = nodes.slice(1).map(node => ({ from: node.id, to: target.id }))
  const refs = collectImageReferences(target, nodes, edges), references = videoInputReferences(refs, [])
  assert.deepEqual(refs.map(ref => ref.assetId), ['own', 'a', 'b', 't1', 't2'])
  assert.deepEqual(references.map(ref => ref.name), [own.name, sourceA.title, sourceB.title, '第一张.png', '第二张.png'])
  assert.equal(references[0].token, '{{参考图:own}}')
  assert.notEqual(references[1].token, references[2].token)
  assert.equal(references[3].nodeId, undefined)
  const metas = [...videoInputMetas(refs, []), { nodeId: 'text', name: '文字正文', kind: '任务', thumb: '', token: '{{任务:text:文字任务}}' }]
  assert.match(refTextToHtml('{{图片:a:旧名.png}}', metas), /data-thumb="\/asset\/a\/preview\?size=512"/)
  assert.match(refTextToHtml('{{图片:b:旧名.png}}', metas), /data-thumb="\/asset\/b\/preview\?size=512"/)
  assert.match(refTextToHtml('{{图片:text:第二张.png}}', metas), /data-thumb="\/asset\/t2\/preview\?size=512"/)
  assert.doesNotMatch(refTextToHtml('{{图片:text:不存在.png}}', metas), /文字正文|\/asset\/t1|\/asset\/t2/)
})

test('输入期间重命名只原位更新引用芯片，保留记号与未提交正文 DOM', () => {
  const { refreshReferenceChips } = logic('refInput')
  const token = '{{图片:source:图片（12）.png}}'
  const label = { textContent: '图片（12）.png' }, image = { src: '/old', setAttribute(key, value) { this[key] = value } }
  const chip = { title: label.textContent, dataset: { token, name: label.textContent, thumb: '/old' }, querySelector(selector) { return selector === '.ref-name' ? label : selector === 'img' ? image : null } }
  const draft = { textContent: '正在输入的未提交草稿', caretOffset: 4 }
  const editor = { childNodes: [draft, chip], querySelectorAll: () => [chip], set innerHTML(_) { assert.fail('元数据刷新不能替换编辑器正文或光标') } }
  refreshReferenceChips(editor, [{ nodeId: 'source', name: '人物 孟文景', kind: 'img', token: '{{图片:source:新版本.png}}', thumb: '/current' }])
  assert.equal(chip.dataset.token, token)
  assert.equal(label.textContent, '人物 孟文景')
  assert.equal(chip.title, '人物 孟文景')
  assert.equal(chip.dataset.name, '人物 孟文景')
  assert.equal(chip.dataset.thumb, '/current')
  assert.equal(image.src, '/current')
  assert.equal(editor.childNodes[0], draft)
  assert.deepEqual(draft, { textContent: '正在输入的未提交草稿', caretOffset: 4 })
})

test('全部任务共用的引用卡片保留音频与图片原名、空格和特殊字符', () => {
  const { refTextToHtml } = logic('refInput')
  const { videoInputMetas, videoInputReferences } = logic('videoInputReferences')
  const audio = { assetId: 'audio', name: '对白 01 & <终版>.wav', kind: 'audio' }
  const html = refTextToHtml(`{{附件:${audio.name}}}`, videoInputMetas([], [audio]))
  assert.match(html, /class="ref-name">对白 01 &amp; &lt;终版&gt;.wav/)
  assert.match(html, /title="对白 01 &amp; &lt;终版&gt;.wav"/)
  assert.doesNotMatch(html, /<终版>/)
  assert.equal(videoInputReferences([], [audio])[0].name, audio.name)
  const metas = [
    { name: 'a b.png', token: '{{图片:up:a b.png}}', kind: 'img', thumb: '/spaced' },
    { name: 'ab.png', token: '{{图片:up:ab.png}}', kind: 'img', thumb: '/plain' },
  ]
  assert.match(refTextToHtml('{{图片:up:a b.png}}', metas), /data-thumb="\/spaced"/)
  assert.match(refTextToHtml('{{图片：up：ab.png}}', metas), /data-thumb="\/plain"/)
})

test('视频编辑器提供图文输入、首尾帧槽位与完整参数且无 Token', () => {
  const { collectVideoReferences } = logic('videoModes')
  const opts = fixture(1)
  const models = [{ ref: 'h3', name: '系统 H3', source: 'platform', protocol: 'autodl-minimax-h3', ready: true }]
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'h3', video: { mode: 'omni', seed: 123, resolution: '1080p' }, attachments: [{ assetId: 'a', name: '首帧.png', kind: 'img' }, { assetId: 'b', name: '尾帧.png', kind: 'img' }] }
  const flow = { imageEdges: [], nodes: opts.nodes, videoModels: models, videoReferencesFor: (id) => collectVideoReferences(id, opts.nodes, []) }
  const Prompt = load(resolve(root, 'src/pages/storyboard-flow/components/VideoPromptDialog.tsx')).default
  let node = buildNodeViews(opts)[0]
  let html = renderToString(React.createElement(Prompt, { flow, node }))
  assert.match(html, /上传参考图/)
  assert.match(html, /从资产库选择/)
  assert.equal((html.match(/aria-label="任务输入内容"/g) ?? []).length, 1)
  assert.doesNotMatch(html, /type="password"/)
  assert.match(html, /aria-label="任务消费：—"/)
  assert.match(html, /aria-label="视频时长滑杆"[^>]*max="10"/)
  assert.match(html, /1080p/)
  for (const label of ['视频任务编辑器', '视频生成模式', '视频模型', '视频画面比例']) assert.equal((html.match(new RegExp(`aria-label="${label}"`, 'g')) ?? []).length, 1)
  assert.equal((html.match(/role="region" aria-label="视频任务编辑器"/g) ?? []).length, 1)
  opts.nodes[0].video = { mode: 'frames', firstFrameAssetId: 'b', lastFrameAssetId: 'a' }
  node = buildNodeViews(opts)[0]
  html = renderToString(React.createElement(Prompt, { flow, node }))
  assert.match(html, /aria-label="首帧图片"/)
  assert.match(html, /aria-label="尾帧图片"/)
  assert.match(html, /交换首尾帧/)
  assert.doesNotMatch(html, /aria-label="随机种子"|value="1080p"/)
  assert.match(html, /aria-label="视频时长滑杆"[^>]*max="15"/)
  for (const label of ['首帧图片', '尾帧图片']) assert.equal((html.match(new RegExp(`aria-label="${label}"`, 'g')) ?? []).length, 1)
})
const { buildNodeViews, assembleAutomaticInput } = logic('nodeViews')

function fixture(count) {
  const nodes = Array.from({ length: count }, (_, i) => ({ id: 'n' + i, title: '任务' + i, icon: 'custom', io: false, model: 'mock', x: i % 20 * 280, y: Math.floor(i / 20) * 230, instr: '提示词', instructions: '指令', input: '', reads: [], writes: [] }))
  const runStates = Object.fromEntries(nodes.map((n) => [n.id, { status: 'done', output: '中文产出'.repeat(2500), tokens: 10, durationMs: 20 }]))
  return { nodes, nodeById: new Map(nodes.map((n) => [n.id, n])), upstreamIdsByNode: new Map(nodes.slice(1).map((n, i) => [n.id, [nodes[i].id]])), runStates, runStatus: 'done', selected: null, multiSelected: new Set(), settingsOpen: false, instrNodeId: null, inputNodeId: null, renamingNodeId: null, modelNames: new Map(), videoModelNames: new Map() }
}

test('自动输入短预览有界，选中编辑器得到完整正文', () => {
  const opts = fixture(1000)
  let views = buildNodeViews(opts)
  assert.ok(views.every((v) => v.inputContent.length < 200))
  opts.selected = 'n10'; opts.settingsOpen = true
  views = buildNodeViews(opts)
  const full = assembleAutomaticInput(opts.nodes[10], opts.nodeById, opts.upstreamIdsByNode, opts.runStates)
  // 文字任务编辑器只承载本块正文；自动上游正文通过顶部卡片及运行时上下文提供。
  assert.equal(views[10].inputContent, '')
  assert.equal(views[10].automaticInputContent, full)
  assert.equal(full, opts.runStates.n9.output)
  opts.nodes[10] = { ...opts.nodes[10], inputMode: 'override', input: '用户完整覆盖' }
  assert.equal(buildNodeViews(opts)[10].inputContent, '用户完整覆盖')
  assert.equal(buildNodeViews(opts)[10].inputReadOnly, false)
})

test('连线输入按任务类型分流：文字任务保留本块正文，直通任务显示上游原文', () => {
  for (const role of ['input', 'output', 'work', 'universal', 'image', 'video']) {
    const opts = fixture(3)
    const node = { ...opts.nodes[2], role, input: '旧自定义输入', inputMode: 'override' }
    opts.nodes[2] = node
    opts.nodeById.set(node.id, node)
    opts.selected = node.id; opts.settingsOpen = true
    opts.upstreamIdsByNode.set(node.id, ['n0', 'n0', 'n1'])
    opts.runStates.n0.output = '  上游第一段\n\n保留换行\n'
    opts.runStates.n1.output = '另一段输出'
    const raw = opts.runStates.n0.output + '\n\n' + opts.runStates.n1.output
    assert.equal(assembleAutomaticInput(node, opts.nodeById, opts.upstreamIdsByNode, opts.runStates), raw)
    assert.equal(assembleAutomaticInput(node, opts.nodeById, opts.upstreamIdsByNode, opts.runStates, 7), raw.slice(0, 7))
    const view = buildNodeViews(opts)[2]
    if (role === 'work' || role === 'universal') {
      assert.equal(view.inputContent, '旧自定义输入')
      assert.equal(view.inputReadOnly, false)
      assert.equal(view.upstreamTextReferences?.length, 2)
    } else {
      assert.equal(view.inputContent, raw)
      assert.equal(view.inputReadOnly, role !== 'video')
    }
    opts.runStates.n0.output = ''; opts.runStates.n1.output = ''
    assert.equal(buildNodeViews(opts)[2].inputContent, role === 'work' || role === 'universal' ? '旧自定义输入' : '')
    opts.upstreamIdsByNode.delete(node.id)
    assert.equal(buildNodeViews(opts)[2].inputContent, logic('taskInput').standaloneInput(node))
    assert.equal(buildNodeViews(opts)[2].inputReadOnly, false)
  }
})

test('直通节点的连接输入窗口显示顶部来源，正文区域只读', () => {
  const opts = fixture(2)
  opts.nodes[1].role = 'output'
  opts.nodes[1].io = true
  opts.inputNodeId = 'n1'
  opts.runStates.n0.output = '  上游内容\n第二行'
  const InputDialog = load(resolve(root, 'src/pages/storyboard-flow/components/InputDialog.tsx')).default
  const view = buildNodeViews(opts)[1]
  const html = renderToString(React.createElement(InputDialog, { flow: { inputNode: opts.nodes[1], inputNodeView: view, inputAttachViews: [] }, setEditorEl() {} }))
  assert.match(html, /readonly=""/i)
  assert.ok(html.includes(opts.runStates.n0.output.replace(/\s+/g, ' ').trim()))
  assert.match(html, /上游文字输入/)
  assert.match(html, /readOnly=""|readonly=""/i)
  assert.doesNotMatch(html, /自定义|恢复自动|去除空行|上传附件/)
})

test('画布按全部节点边界居中，支持负坐标、图片尺寸和空工作流', () => {
  const { fitCanvasViewport, snapshotViewport } = logic('canvasViewport')
  const size = { width: 1000, height: 700 }
  const nodes = [{ x: -700, y: -300, width: 204, height: 600 }, { x: 1300, y: 400, width: 204, height: 160 }]
  const fit = fitCanvasViewport(nodes, size)
  const snapshot = snapshotViewport(fit.pan, fit.zoom, size)
  assert.ok(Math.abs(snapshot.center.x - 402) < 1e-9)
  assert.ok(Math.abs(snapshot.center.y - 130) < 1e-9)
  assert.ok(fit.zoom < 1 && fit.zoom >= 0.1)
  for (const node of nodes) {
    assert.ok(node.x * fit.zoom + fit.pan.x >= 59.99)
    assert.ok((node.x + node.width) * fit.zoom + fit.pan.x <= 940.01)
    assert.ok(node.y * fit.zoom + fit.pan.y >= 59.99)
    assert.ok((node.y + node.height) * fit.zoom + fit.pan.y <= 640.01)
  }
  const empty = fitCanvasViewport([], size)
  assert.deepEqual(empty, { pan: { x: 500, y: 350 }, zoom: 1 })
  assert.equal(fitCanvasViewport([{ x: 100, y: 200 }], size).zoom, 1)
})

test('画布恢复位置及缩放优先于默认居中，窗口变化保持世界坐标中心', () => {
  const { snapshotViewport, restoreViewport, parseViewport, viewportStorageKey } = logic('canvasViewport')
  const pan = { x: -1800, y: 327.5 }
  const originalSize = { width: 1200, height: 800 }
  for (const zoom of [0.1, 0.85, 1.6, 4, 8]) {
    const saved = snapshotViewport(pan, zoom, originalSize)
    const decoded = parseViewport(JSON.stringify(saved))
    assert.deepEqual(restoreViewport(decoded, originalSize), { pan, zoom })
    const smallSize = { width: 390, height: 600 }
    const smaller = restoreViewport(decoded, smallSize)
    assert.deepEqual(snapshotViewport(smaller.pan, smaller.zoom, smallSize), saved)
  }
  assert.notEqual(viewportStorageKey('wf_a'), viewportStorageKey('wf_b'))
  const saved = snapshotViewport(pan, 1, originalSize)
  for (const value of [null, '', 'not-json', '{}', '{"version":1,"center":{}}', JSON.stringify({ ...saved, zoom: 0 }), JSON.stringify({ ...saved, zoom: 9 }), JSON.stringify({ ...saved, center: { x: '123', y: 5 } })]) assert.equal(parseViewport(value), null)
})

test('画布视角分工作流存取，禁用本地存储时安全回退', () => {
  const { readViewport, writeViewport } = logic('canvasViewport')
  const oldStorage = globalThis.localStorage
  const data = new Map()
  const first = { version: 1, center: { x: -222, y: 456 }, zoom: 1.2 }
  const second = { version: 1, center: { x: 999, y: -50 }, zoom: 0.4 }
  try {
    globalThis.localStorage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
    assert.equal(readViewport('wf_a'), null)
    writeViewport('wf_a', first); writeViewport('wf_b', second)
    assert.deepEqual(readViewport('wf_a'), first)
    assert.deepEqual(readViewport('wf_b'), second)
    globalThis.localStorage = { getItem() { throw new Error('禁用存储') }, setItem() { throw new Error('禁用存储') } }
    assert.equal(readViewport('wf_a'), null)
    assert.doesNotThrow(() => writeViewport('wf_a', first))
  } finally {
    if (oldStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = oldStorage
  }
})

test('千节点画布只挂载可见卡片，保留屏外选中节点', () => {
  const opts = fixture(1000)
  opts.selected = 'n999'
  const views = buildNodeViews(opts)
  const { intersects } = logic('useCanvasWindow')
  assert.equal(intersects({ x: -200, y: -200 }, { x: -500, y: -500, width: 600, height: 600, zoom: 1 }), true)
  const FlowCanvas = load(resolve(root, 'src/pages/storyboard-flow/components/FlowCanvas.tsx')).default
  const noop = () => {}
  const searchIndex = logic('canvasSearch').buildCanvasSearchIndex(opts.nodes, opts.nodeById, opts.upstreamIdsByNode, opts.runStates)
  const props = { workflowId: 'test-canvas', searchIndex, loadSearchDetails: async () => searchIndex, loaded: true, uploads: [], groups: [], selectionCount: 0, nodeViews: views, edgeViews: [], nodeElRef: () => noop, edgeElRef: () => noop }
  props.selectionTools = { enabled: true, mode: false, imageCount: 0, category: 'mixed', onToggle: noop, onCategory: noop }
  for (const key of ['setWrapEl','setWorldEl','setGhostEl','setMarqueeEl','onCanvasMouseDown','onNodeMouseDown','onPortMouseDown','onEdgeClick','onCanvasContextMenu','onNodeContextMenu','onNodeSettingsClick','onNodeDeleteClick','onNodeDoubleClick','onNodeRenameStart','onNodeRenameCommit','onNodeRunClick','onNodeResumeClick','zoomIn','zoomOut','zoomReset']) props[key] = noop
  const html = renderToString(React.createElement(FlowCanvas, props))
  const mounted = [...html.matchAll(/data-node-id=/g)].length
  assert.ok(mounted < 80, '不应把千节点全部挂入 DOM')
  assert.ok(html.includes('data-node-id="n999"'))
  console.log('千节点 SSR 当前视口挂载卡片:', mounted)
})

test('卡片比较跳过未展示的长正文，保留标题/位置变化', () => {
  const { equalNodeCard } = logic('useNodeCard')
  const node = buildNodeViews(fixture(2))[1]
  const before = { node, actions: {}, compact: false }
  assert.equal(equalNodeCard(before, { ...before, node: { ...node, output: '另一份很长的输出' } }), true)
  assert.equal(equalNodeCard(before, { ...before, node: { ...node, title: '新标题' } }), false)
  assert.equal(equalNodeCard(before, { ...before, node: { ...node, multiSelected: true } }), false)
  assert.equal(equalNodeCard(before, { ...before, node: { ...node, x: 999 } }), false)
  assert.equal(equalNodeCard(before, { ...before, searchMatched: true }), false)
})

test('画布缓冲窗口平移复用，跨边界、快速跳转和缩放均覆盖当前视口', () => {
  const { bufferedViewport, needsCanvasWindow, intersects } = logic('canvasWindow')
  for (const zoom of [0.1, 0.35, 1, 4, 8]) {
    let view = { x: -1200, y: -400, width: 1440 / zoom, height: 850 / zoom, zoom }
    let window = bufferedViewport(view), changes = 0
    for (let frame = 1; frame <= 120; frame++) {
      view = { ...view, x: view.x + 4 / zoom, y: view.y + 1 / zoom }
      if (needsCanvasWindow(window, view)) { window = bufferedViewport(view); changes++ }
      for (const [x, y] of [[view.x, view.y], [view.x + view.width, view.y + view.height]]) {
        assert.equal(intersects({ x, y, width: 1, height: 1 }, window, 0), true)
      }
    }
    assert.ok(changes <= 2, '连续平移不应逐帧重建节点列表')
    assert.ok((window.width - view.width) * zoom <= 640.001, '缓冲范围只占固定屏幕宽度')
    const jump = { ...view, x: 100000, y: -50000 }
    assert.equal(needsCanvasWindow(window, jump), true)
    assert.equal(needsCanvasWindow(bufferedViewport(jump), jump), false)
    const zoomOut = { ...jump, width: jump.width * 2, height: jump.height * 2, zoom: zoom / 2 }
    assert.equal(needsCanvasWindow(bufferedViewport(jump), zoomOut), true)
  }
  assert.equal(needsCanvasWindow(bufferedViewport({ x: 0, y: 0, width: 100, height: 100, zoom: 0.56 }), { x: 0, y: 0, width: 100, height: 100, zoom: 0.55 }), true)
})

test('画布实时视角只通知变化，独立画布与卸载监听不会互相影响', () => {
  const { createCanvasViewportSource, INITIAL_VIEWPORT } = logic('canvasWindow')
  const first = createCanvasViewportSource(), second = createCanvasViewportSource()
  const seen = []
  const stop = first.subscribe(view => seen.push(view))
  first.publish({ ...INITIAL_VIEWPORT })
  assert.equal(seen.length, 0)
  const moved = { ...INITIAL_VIEWPORT, x: -500, zoom: 2 }
  first.publish(moved)
  assert.deepEqual(seen, [moved])
  assert.equal(first.read(), moved)
  assert.equal(second.read(), INITIAL_VIEWPORT)
  stop()
  first.publish({ ...moved, x: 1000 })
  assert.equal(seen.length, 1)
})

test('虚拟列表末尾和清空数据不会越界', () => {
  const { virtualRange } = logic('useVirtualRows')
  for (const count of [0, 1, 1000]) {
    const range = virtualRange(count, 28, 999999, 300)
    assert.ok(range.start <= range.end && range.end <= count && range.end - range.start < 25)
  }
})

test('轮询单飞、隐藏暂停、游标重试和取消后的旧响应隔离', async () => {
  const events = new EventTarget()
  globalThis.document = Object.assign(events, { hidden: false })
  const timers = new Map(); let seq = 0
  globalThis.window = { setTimeout: (fn) => { timers.set(++seq, fn); return seq }, clearTimeout: (id) => timers.delete(id) }
  const calls = []; let complete
  fetchUpdates = (...args) => { calls.push(args); return new Promise((resolve) => { complete = resolve }) }
  const applied = []
  const { pollRun } = logic('runPolling')
  const cancel = pollRun('wf_1', 'rn_1', (update) => applied.push(update))
  assert.equal(calls.length, 1)
  events.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls.length, 1)
  complete({ version: 4, logOffset: 2, reset: true, status: 'running', states: {}, logs: [] })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(applied.length, 1)
  document.hidden = true; events.dispatchEvent(new Event('visibilitychange'))
  assert.equal(timers.size, 0)
  document.hidden = false; events.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls[1][2], 4); assert.equal(calls[1][3], 2)
  cancel()
  assert.equal(calls[1][4].aborted, true)
  complete({ version: 5, logOffset: 3, status: 'done', states: {}, logs: [] })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(applied.length, 1)
  assert.equal(timers.size, 0)
  delete globalThis.window; delete globalThis.document
})

test('千节点派生基准记录（不把硬件耗时用作脆弱断言）', () => {
  const opts = fixture(1000)
  const samples = []
  for (let i = 0; i < 25; i++) { const start = performance.now(); buildNodeViews(opts); samples.push(performance.now() - start) }
  samples.sort((a, b) => a - b)
  console.log('千节点派生中位耗时(ms):', samples[12].toFixed(2))
})

test('右键菜单坐标不越过屏幕边界，键盘唤起锚定触发控件', () => {
  const { contextMenuPosition, contextMenuAnchor } = logic('useFlowContextMenu')
  assert.deepEqual(contextMenuPosition(990, 790, 296, 450, 1000, 800), { x: 696, y: 342 })
  assert.deepEqual(contextMenuPosition(-100, -100, 296, 450, 1000, 800), { x: 8, y: 8 })
  assert.deepEqual(contextMenuPosition(319, 479, 304, 464, 320, 480), { x: 8, y: 8 })
  assert.deepEqual(contextMenuAnchor({ clientX: 60, clientY: 90 }), { x: 60, y: 90 })
  assert.deepEqual(contextMenuAnchor({ clientX: 0, clientY: 0, currentTarget: { getBoundingClientRect: () => ({ left: 10, top: 50, width: 200, height: 60 }) } }), { x: 110, y: 80 })
})

test('画布右键阻止原生菜单及冒泡，文本编辑保留复制粘贴', () => {
  const { stopContextMenu, keepTextContextMenu } = logic('useFlowContextMenu')
  let prevented = 0; let stopped = 0
  const event = { preventDefault: () => prevented++, stopPropagation: () => stopped++ }
  stopContextMenu(event)
  assert.equal(prevented, 1); assert.equal(stopped, 1)
  const originalElement = globalThis.Element
  globalThis.Element = class { closest() { return this.editable ? this : null } }
  try {
    const target = new Element()
    assert.equal(keepTextContextMenu({ ...event, target }), false)
    target.editable = true
    assert.equal(keepTextContextMenu({ ...event, target }), true)
    assert.equal(prevented, 1, '文本编辑区不能 preventDefault')
    assert.equal(stopped, 2, '文本菜单不能冒泡打开画布菜单')
  } finally {
    if (originalElement === undefined) delete globalThis.Element
    else globalThis.Element = originalElement
  }
})

test('菜单方向键循环、首尾定位及空列表安全', () => {
  const { contextMenuIndex } = logic('useFlowContextMenu')
  assert.equal(contextMenuIndex('ArrowDown', 2, 3), 0)
  assert.equal(contextMenuIndex('ArrowUp', 0, 3), 2)
  assert.equal(contextMenuIndex('ArrowUp', -1, 3), 2)
  assert.equal(contextMenuIndex('ArrowDown', -1, 3), 0)
  assert.equal(contextMenuIndex('Home', 2, 3), 0)
  assert.equal(contextMenuIndex('End', 0, 3), 2)
  assert.equal(contextMenuIndex('ArrowDown', 0, 0), null)
  assert.equal(contextMenuIndex('Delete', 0, 3), null)
})

function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  if (!React.isValidElement(tree)) return []
  return [tree, ...elements(tree.props.children)]
}
function elementText(tree) {
  if (Array.isArray(tree)) return tree.map(elementText).join('')
  if (React.isValidElement(tree)) return elementText(tree.props.children)
  return typeof tree === 'string' ? tree : ''
}



test('任务、模板与空白画布显示各自菜单，操作按钮绑定正确', () => {
  const FlowContextMenu = load(resolve(root, 'src/pages/storyboard-flow/components/FlowContextMenu.tsx')).default
  const calls = []
  const base = { templates: [], canResume: false }
  for (const key of ['onEditNode', 'onRename', 'onSaveTemplate', 'onDuplicate', 'onDelete', 'onUseTemplate', 'onDeleteTemplate', 'onAddBlank']) base[key] = (...args) => calls.push([key, ...args])
  assert.equal(FlowContextMenu({ ...base, menu: null }), null)
  const tree = FlowContextMenu({ ...base, menu: { kind: 'node', title: '分镜任务', nodeId: 'n7' } })
  const buttons = elements(tree).filter((el) => el.props.role === 'menuitem')
  const click = (label) => buttons.find((el) => elementText(el).includes(label)).props.onClick()
  click('编辑任务');
  assert.ok(!buttons.some((el) => elementText(el) === '输入内容'));
  click('重命名'); click('存为模板'); click('复制节点'); click('删除节点')
  assert.deepEqual(calls.splice(0), [['onEditNode'], ['onRename'], ['onSaveTemplate'], ['onDuplicate'], ['onDelete']])
  assert.equal(buttons.find((el) => elementText(el).includes('续跑')).props.disabled, true)
  assert.equal(tree.props['aria-label'], '分镜任务')
  assert.ok(!elementText(tree).includes('删除模板'))
  let prevented = false; let stopped = false
  tree.props.onContextMenu({ preventDefault: () => { prevented = true }, stopPropagation: () => { stopped = true } })
  assert.ok(prevented && stopped, '菜单本身右键不应弹浏览器菜单')
  const templateTree = FlowContextMenu({ ...base, menu: { kind: 'template', title: '角色模板', templateId: 'tpl7' } })
  const templateButtons = elements(templateTree).filter((el) => el.props.role === 'menuitem')
  assert.deepEqual(templateButtons.map(elementText), ['添加到画布', '✕删除模板'])
  templateButtons.forEach((button) => button.props.onClick())
  assert.deepEqual(calls.splice(0), [['onUseTemplate'], ['onDeleteTemplate']])
  const canvasTree = FlowContextMenu({ ...base, menu: { kind: 'canvas', title: '画布操作' } })
  assert.ok(!elementText(canvasTree).includes('删除'))
  elements(canvasTree).find((el) => typeof el.type === 'function' && el.props.onAdd).props.onAdd('work')
  assert.deepEqual(calls.pop(), ['onAddBlank', 'work'])
  for (const menuTree of [tree, templateTree, canvasTree]) {
    const html = renderToString(menuTree)
    assert.match(html, /role="menu"/)
    assert.match(html, /role="menuitem"/)
  }
})

test('媒体来源：图片去重、视频结果优先，参考图不冒充视频，模拟 GIF 正确渲染', () => {
  const { nodeMediaItems, mediaEmptyText } = logic('nodeMedia')
  const attachments = [
    { assetId: 'portrait', name: '竖图.png', kind: 'img', mime: 'image/png' },
    { assetId: 'portrait', name: '重复图片', kind: 'img' },
    { assetId: 'clip', name: '视频.mp4', kind: 'video', mime: 'video/mp4' },
    { assetId: 'music', name: '配乐.mp3', kind: 'audio' },
  ]
  const base = { ...fixture(1).nodes[0], attachments }
  assert.deepEqual(nodeMediaItems({ ...base, role: 'image' }).map((item) => item.assetId), ['portrait'])
  assert.deepEqual(nodeMediaItems({ ...base, role: 'video' }).map((item) => item.assetId), ['clip'])
  const generated = nodeMediaItems({ ...base, role: 'video' }, { outputAssetId: 'generated', outputMime: 'video/mp4' })
  assert.deepEqual(generated.map((item) => [item.assetId, item.kind, item.source]), [['generated', 'video', 'output'], ['clip', 'video', 'attachment']])
  assert.equal(nodeMediaItems({ ...base, role: 'video' }, { outputAssetId: 'mock', outputMime: 'image/gif' })[0].kind, 'image')
  assert.equal(nodeMediaItems({ ...base, role: 'video', attachments: [attachments[0]] }).length, 0)
  assert.equal(nodeMediaItems({ ...base, role: 'work' }).length, 0)
  assert.match(mediaEmptyText('video', 'running'), /生成中/)
  assert.match(mediaEmptyText('video', 'failed'), /失败/)
  assert.match(mediaEmptyText('image', 'idle'), /添加图片/)
})

test('视频左键进入提示词、图片进入媒体设置，普通任务保留输入编辑及标题交互', () => {
  const { nodeClickTarget } = logic('nodeMedia')
  for (const role of ['image', 'video']) {
    assert.equal(nodeClickTarget(role, false), role === 'video' ? 'instr' : 'settings')
    assert.equal(nodeClickTarget(role, true), null)
  }
  for (const role of ['work', 'input', 'output', 'universal', undefined]) {
    assert.equal(nodeClickTarget(role, false), 'input')
    assert.equal(nodeClickTarget(role, true), null)
  }
})

test('所有任务与素材共用可编辑标题，右键重命名均绑定同一入口', () => {
  const NodeCard = load(resolve(root, 'src/pages/storyboard-flow/components/NodeCard.tsx')).default
  const Menu = load(resolve(root, 'src/pages/storyboard-flow/components/FlowContextMenu.tsx')).default
  const variants = ['image', 'video', 'work', 'universal', 'input', 'output'].map(role => ({ role }))
  variants.push({ role: 'image', imageDisplayOnly: true }, ...['video', 'audio', 'doc'].map(kind => ({ role: 'work', mediaDisplayOnly: true, attachments: [{ assetId: 'material', name: `原文件.${kind}`, kind }] })))
  for (const variant of variants) {
    const opts = fixture(1)
    opts.nodes[0] = { ...opts.nodes[0], ...variant, title: '当前块名称' }
    const node = buildNodeViews(opts)[0], actions = { nodeElRef: () => () => {} }
    const resting = renderToString(React.createElement(NodeCard, { node, actions, compact: false }))
    assert.equal((resting.match(/data-node-title="true"/g) ?? []).length, 1)
    assert.match(resting, /双击重命名/)
    const editing = renderToString(React.createElement(NodeCard, { node: { ...node, renaming: true }, actions, compact: false }))
    assert.equal((editing.match(/aria-label="重命名任务块"/g) ?? []).length, 1)
    assert.match(editing, /value="当前块名称"/)
    let calls = 0
    const onRename = () => { calls++ }
    const controls = elements(Menu({ menu: { kind: 'node', nodeRole: variant.role, imageDisplayOnly: variant.imageDisplayOnly, mediaDisplayOnly: variant.mediaDisplayOnly, title: node.title }, templates: [], onRename }))
    const rename = controls.filter(item => item.type === 'button' && item.props.onClick === onRename)
    assert.equal(rename.length, 1)
    rename[0].props.onClick()
    assert.equal(calls, 1)
  }
})

test('媒体卡片保留媒体布局，已生成视频提供块内播放控件且不自动播放', () => {
  const NodeCard = load(resolve(root, 'src/pages/storyboard-flow/components/NodeCard.tsx')).default
  const opts = fixture(3)
  opts.nodes[0] = { ...opts.nodes[0], role: 'image', io: true, attachments: [{ assetId: 'photo', name: '原图.png', kind: 'img' }] }
  opts.nodes[1] = { ...opts.nodes[1], role: 'video' }
  opts.runStates.n1 = { ...opts.runStates.n1, outputAssetId: 'movie', outputMime: 'video/mp4' }
  const views = buildNodeViews(opts)
  const actions = { nodeElRef: () => () => {} }
  for (const compact of [false, true]) {
    for (const node of views.slice(0, 2)) {
      const html = renderToString(React.createElement(NodeCard, { node, actions, compact }))
      assert.doesNotMatch(html, /class="foot"|class="body"|任务提示词|当前输入/)
      assert.equal((html.match(/<button\b/g) ?? []).length, node.role === 'video' ? 3 : 0)
      assert.equal((html.match(/<button[^>]*aria-haspopup="menu"/g) ?? []).length, 0)
      assert.equal((html.match(/<span[^>]*aria-haspopup="menu"/g) ?? []).length, 2)
      assert.match(html, /aria-label="编辑(图片|视频)任务/)
      assert.match(html, /data-canvas-port="true"/, '仍可拖出连线')
      assert.doesNotMatch(html, /class="caption"/, '媒体卡片不再显示底部文字栏')
      assert.match(html, node.role === 'image' ? /<img\b[^>]*src="\/asset\/photo\/preview\?size=512"/ : /<video\b[^>]*src="\/asset\/movie"/)
      assert.doesNotMatch(html, /controls=""|autoPlay=""/i, '使用独立播放条，不启用原生大控件或自动播放')
      if (node.role === 'video') { assert.match(html, /aria-label="播放视频"/); assert.match(html, /aria-label="播放进度"/); assert.match(html, /preload="metadata"/) }
    }
  }
  assert.doesNotMatch(renderToString(React.createElement(NodeCard, { node: views[2], actions, compact: false })), /class="foot"|仅运行当前任务块|重跑当前及下游任务|打开任务编辑器|删除节点/)
  // 图片及弹窗预览完整显示，视频画布卡片通过独立 cover 类铺满，不使用拉伸。
  const css = readFileSync(resolve(root, 'src/pages/storyboard-flow/styles/mediaPreview.module.css'), 'utf8')
  assert.match(css, /object-fit:\s*contain/)
  assert.match(css, /\.cover \.media\s*\{\s*object-fit:\s*cover/)
  assert.doesNotMatch(css, /object-fit:\s*fill/)
})

test('仅视频画布块使用铺满模式，图片块和编辑弹窗仍按完整画面预览', () => {
  const Media = load(resolve(root, 'src/pages/storyboard-flow/components/MediaNodeContent.tsx')).default
  const Preview = load(resolve(root, 'src/pages/storyboard-flow/components/MediaPreview.tsx')).default
  const Player = load(resolve(root, 'src/pages/storyboard-flow/components/CanvasVideoPlayer.tsx')).default
  for (const role of ['image', 'video']) {
    const media = { assetId: 'media', url: '/test', kind: role === 'video' ? 'video' : 'image', name: '素材', source: 'output' }
    const node = { role, title: '任务', mediaItems: [media], mediaNotice: '', mediaEmptyText: '' }
    const preview = elements(Media({ node })).find((item) => item.type === (role === 'video' ? Player : Preview))
    assert.equal(preview.props.media, media)
    if (role === 'image') assert.equal(preview.props.fit, 'contain')
    assert.doesNotMatch(renderToString(React.createElement(Preview, { media, controls: true })), /class="[^"]*cover/)
  }
})

test('重新生成位于右键菜单，绑定仅当前任务，运行期间禁用', () => {
  const { videoGenerationState } = logic('nodeMedia')
  const Media = load(resolve(root, 'src/pages/storyboard-flow/components/MediaNodeContent.tsx')).default
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video' }
  let view = buildNodeViews(opts)[0]
  assert.deepEqual(videoGenerationState(view), { hasGeneratedVideo: false, generationLabel: '生成视频' })
  const uploaded = { ...view, mediaItems: [{ source: 'attachment', kind: 'video', url: '/uploaded.mp4' }] }
  assert.equal(videoGenerationState(uploaded).hasGeneratedVideo, false)
  assert.equal(elements(Media({ node: uploaded })).filter((el) => el.type === 'button').length, 0)
  opts.runStates.n0 = { ...opts.runStates.n0, outputAssetId: 'movie', outputMime: 'video/mp4' }
  view = buildNodeViews(opts)[0]
  assert.deepEqual(videoGenerationState(view), { hasGeneratedVideo: true, generationLabel: '重新生成' })
  assert.equal(elements(Media({ node: view })).filter((el) => el.type === 'button').length, 0)
  const Menu = load(resolve(root, 'src/pages/storyboard-flow/components/FlowContextMenu.tsx')).default
  const calls = []
  const menuProps = { menu: { kind: 'node', nodeRole: 'video', nodeId: 'n0', title: '视频' }, templates: [], canRun: true, videoRunLabel: videoGenerationState(view).generationLabel, onRunNode: () => calls.push('single'), onResume: () => calls.push('downstream') }
  const buttonOf = (props) => elements(Menu(props)).find((el) => el.props.role === 'menuitem' && elementText(el).includes('重新生成'))
  const button = buttonOf(menuProps)
  assert.equal(elementText(button), '重新生成（仅当前任务）')
  assert.match(button.props.title, /当前视频块.*保留已有结果.*仅运行当前任务/)
  button.props.onClick()
  assert.deepEqual(calls, ['single'])
  assert.equal(buttonOf({ ...menuProps, canRun: false }).props.disabled, true)
  for (const statusCls of ['stRunning', 'stQueued']) assert.equal(videoGenerationState({ ...view, statusCls }).generationLabel, '生成中…')
  assert.equal(videoGenerationState({ ...view, statusCls: 'stFailed', mediaItems: [] }).generationLabel, '重新生成')
  const Dialog = load(resolve(root, 'src/pages/storyboard-flow/components/VideoPromptDialog.tsx')).default
  const flow = { imageEdges: [], nodes: [], videoReferencesFor: () => [], videoModels: [{ ref: 'mock', name: '测试模型', source: 'builtin' }], instrAttachViews: [] }
  const html = renderToString(React.createElement(Dialog, { flow, node: view }))
  assert.match(html, /重新生成/)
  assert.doesNotMatch(html, />生成视频</)
})

test('视频新版本只连接原视频，保存完整输入快照并保留原接口与产物', () => {
  const { createVideoVersion, shouldCreateVideoVersion } = logic('videoVersions')
  const opts = fixture(3)
  const source = { ...opts.nodes[1], role: 'video', title: '视频生成', input: '刚修改的提示词', video: { mode: 'omni', seed: 42, durationSec: 8, resolution: '1080p' }, attachments: [{ assetId: 'ref-a', name: '角色.png', kind: 'img' }], inputs: [{ id: 'custom-in', name: '参考', side: 'top' }], outputs: [{ id: 'custom-out', name: '结果', side: 'bottom' }] }
  opts.nodes[1] = source
  const edges = [{ from: 'n0', to: 'n1', fromPort: 'up-out', toPort: 'custom-in' }, { from: 'n1', to: 'n2', fromPort: 'custom-out' }]
  const before = structuredClone({ nodes: opts.nodes, edges })
  const copy = createVideoVersion(opts.nodes, edges, 'n1', 'version-2', new Map(), opts.runStates)
  assert.equal(copy.node.title, '视频生成 · 版本 2')
  assert.equal(copy.node.input, opts.runStates.n0.output)
  assert.equal(copy.node.instructions, source.instructions)
  assert.equal(copy.node.instr, '')
  for (const key of ['video', 'attachments', 'inputs', 'outputs', 'reads', 'writes']) {
    assert.deepEqual(copy.node[key], source[key])
    assert.notEqual(copy.node[key], source[key])
  }
  assert.deepEqual(copy.edges, [...edges, { from: 'n1', to: 'version-2', fromPort: 'custom-out', toPort: 'custom-in', kind: 'version' }])
  assert.equal(copy.edges.some((edge) => edge.from === 'version-2'), false)
  assert.deepEqual({ nodes: opts.nodes, edges }, before)
  const next = createVideoVersion(copy.nodes, copy.edges, 'version-2', 'version-3')
  assert.equal(next.node.title, '视频生成 · 版本 3')
  assert.equal(next.node.input, copy.node.input)
  assert.deepEqual(next.edges.at(-1), { from: 'version-2', to: 'version-3', fromPort: 'custom-out', toPort: 'custom-in', kind: 'version' })
  assert.equal(createVideoVersion(next.nodes, next.edges, 'n1', 'version-4', new Map(), opts.runStates).node.title, '视频生成 · 版本 4')
  assert.equal(shouldCreateVideoVersion(source, undefined), false)
  for (const status of ['done', 'failed']) assert.equal(shouldCreateVideoVersion(source, { status }), true)
  assert.equal(shouldCreateVideoVersion(source, { status: 'idle' }), false)
  assert.equal(shouldCreateVideoVersion(opts.nodes[0], { status: 'done', outputAssetId: 'movie' }), false)
  assert.equal(createVideoVersion(opts.nodes, edges, 'n0', 'new'), null)
  assert.equal(createVideoVersion(opts.nodes, edges, 'n1', 'n0'), null)
  assert.equal(createVideoVersion(opts.nodes, [], 'n1', 'standalone').edges[0].from, 'n1')
})

test('视频版本保留上游参考图快照、支持修改输入，不消费版本父节点的产物', () => {
  const { createVideoVersion } = logic('videoVersions')
  const { upstreamNodeIndex, nodePorts } = logic('nodePorts')
  const { collectVideoReferences } = logic('videoModes')
  const opts = fixture(2)
  opts.nodes[0].attachments = [{ assetId: 'up-ref', name: '上游参考.png', kind: 'img' }]
  opts.nodes[1] = { ...opts.nodes[1], role: 'video', inputs: [], outputs: [], video: { mode: 'frames', firstFrameAssetId: 'own-ref', lastFrameAssetId: 'up-ref' }, attachments: [{ assetId: 'own-ref', name: '首帧.png', kind: 'img' }] }
  const edges = [{ from: 'n0', to: 'n1' }]
  const copy = createVideoVersion(opts.nodes, edges, 'n1', 'v2', new Map(), opts.runStates)
  assert.equal(nodePorts(copy.nodes.find(n => n.id === 'n1'), 'output').length, 1)
  assert.equal(nodePorts(copy.node, 'input').length, 1)
  assert.deepEqual(opts.nodes[1].outputs, [], '不污染源数组')
  assert.deepEqual(copy.node.attachments.map(a => a.assetId), ['own-ref', 'up-ref'])
  assert.equal(copy.node.video.lastFrameAssetId, 'up-ref')
  assert.equal(upstreamNodeIndex(copy.edges).has('v2'), false)
  opts.runStates.n1.output = '【视频产物】这不是提示词'
  copy.node.input = '修改后的唯一输入'
  copy.nodes[0].attachments = []
  copy.nodes.find(n => n.id === 'n1').attachments = []
  assert.equal(assembleAutomaticInput(copy.node, new Map(copy.nodes.map(n => [n.id, n])), upstreamNodeIndex(copy.edges), opts.runStates), '修改后的唯一输入')
  assert.deepEqual(collectVideoReferences('v2', copy.nodes, copy.edges).map(a => a.assetId), ['own-ref', 'up-ref'])
  const next = createVideoVersion(copy.nodes, copy.edges, 'v2', 'v3')
  assert.equal(next.node.input, '修改后的唯一输入')
  assert.throws(() => createVideoVersion(opts.nodes, edges, 'n1', 'bad'), /完整读取/)
  assert.throws(() => createVideoVersion(opts.nodes, edges, 'n1', 'bad', new Map(), { n0: { ...opts.runStates.n0, outputTruncated: true } }), /完整读取/)
})

test('新视频版本按实际尺寸避让邻近节点，多次生成不覆盖画布块', () => {
  const { createVideoVersion } = logic('videoVersions')
  const { overlapsBox } = logic('graph')
  let nodes = [{ ...fixture(1).nodes[0], role: 'video', id: 'v', x: -200, y: -100 }]
  const geometry = new Map([['v', { x: -200, y: -100, width: 204, height: 170 }], ['img', { x: 44, y: -100, width: 204, height: 900 }]])
  nodes.push({ ...nodes[0], id: 'img', role: 'image', x: 44 })
  for (let i = 0; i < 15; i++) {
    const copy = createVideoVersion(nodes, [], 'v', 'copy-' + i, geometry)
    assert.equal(copy.node.x, 44)
    assert.ok(copy.node.y >= 840)
    const rect = { left: copy.node.x, top: copy.node.y, right: copy.node.x + 204, bottom: copy.node.y + 170 }
    for (const other of nodes) assert.equal(overlapsBox(geometry.get(other.id) ?? other, rect), false)
    nodes = copy.nodes
    geometry.set(copy.node.id, { x: copy.node.x, y: copy.node.y, width: 204, height: 170 })
  }
})

test('仅运行新视频版本，旧视频和全部上下游结果保持不变', () => {
  const { createVideoVersion } = logic('videoVersions')
  const { initialRunStates, executionNodeIds } = logic('runScope')
  const opts = fixture(3)
  opts.nodes[1] = { ...opts.nodes[1], role: 'video' }
  opts.runStates.n1 = { ...opts.runStates.n1, outputAssetId: 'old-video', outputMime: 'video/mp4' }
  const copy = createVideoVersion(opts.nodes, [{ from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }], 'n1', 'new-video', new Map(), opts.runStates)
  assert.deepEqual([...executionNodeIds(copy.nodes, copy.edges, copy.node.id, 'single')], ['new-video'])
  const states = initialRunStates(copy.nodes, copy.edges, opts.runStates, copy.node.id, 'single')
  for (const id of ['n0', 'n1', 'n2']) assert.deepEqual(states[id], opts.runStates[id])
  assert.equal(states['new-video'].status, 'queued')
  assert.equal(states['new-video'].outputAssetId, undefined)
  assert.deepEqual([...executionNodeIds(copy.nodes, copy.edges, 'n1', 'downstream')], ['n1', 'n2'], '版本连线不隐式扩大付费执行范围')
})

test('显式重跑当前任务的单任务范围保留全部上下游原结果', () => {
  const { executionNodeIds, initialRunStates } = logic('runScope')
  const opts = fixture(4)
  opts.nodes[1] = { ...opts.nodes[1], role: 'video' }
  const edges = [{ from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }]
  opts.runStates.n1 = { ...opts.runStates.n1, outputAssetId: 'old-video', outputMime: 'video/mp4' }
  const original = structuredClone(opts.runStates)
  assert.deepEqual([...executionNodeIds(opts.nodes, edges, 'n1', 'single')], ['n1'])
  const states = initialRunStates(opts.nodes, edges, opts.runStates, 'n1', 'single')
  assert.equal(states.n1.status, 'queued')
  for (const id of ['n0', 'n2', 'n3']) assert.deepEqual(states[id], original[id])
  assert.deepEqual(opts.runStates, original)
})

test('媒体文件替换和新运行产物触发卡片更新，未变媒体不会重复刷新', () => {
  const { equalNodeCard } = logic('useNodeCard')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video' }
  opts.runStates.n0 = { ...opts.runStates.n0, outputAssetId: 'old', outputMime: 'image/gif' }
  const before = { node: buildNodeViews(opts)[0], actions: {}, compact: false }
  assert.equal(equalNodeCard(before, { ...before, node: buildNodeViews(opts)[0] }), true)
  opts.runStates.n0 = { ...opts.runStates.n0, outputAssetId: 'new', outputMime: 'video/mp4' }
  assert.equal(equalNodeCard(before, { ...before, node: buildNodeViews(opts)[0] }), false)
  const { equalMediaItems } = logic('nodeMedia')
  assert.equal(equalMediaItems(before.node.mediaItems, [{ ...before.node.mediaItems[0], url: '/replaced' }]), false)
  assert.equal(equalMediaItems(before.node.mediaItems, []), false)
})

test('媒体专用右键菜单有查看/编辑/复制/删除，空媒体禁止查看', () => {
  const FlowContextMenu = load(resolve(root, 'src/pages/storyboard-flow/components/FlowContextMenu.tsx')).default
  for (const nodeRole of ['image', 'video']) {
    const calls = []
    const props = { menu: { kind: 'node', nodeRole, title: '媒体任务', nodeId: 'media1' }, templates: [], canViewMedia: true, canRun: true, canResume: true }
    for (const action of ['onViewMedia', 'onEditNode', 'onDuplicate', 'onDelete', 'onRunNode']) props[action] = () => calls.push(action)
    const tree = FlowContextMenu(props)
    const buttons = elements(tree).filter((el) => el.props.role === 'menuitem')
    for (const label of ['查看', '编辑', '复制', '删除']) buttons.find((el) => elementText(el).includes(label)).props.onClick()
    assert.deepEqual(calls, ['onViewMedia', 'onEditNode', 'onDuplicate', 'onDelete'])
    assert.doesNotMatch(elementText(tree), /AI 润色|存为模板|模型设置/)
    if (nodeRole === 'video') {
      assert.doesNotMatch(elementText(tree), /参数设置/)
      assert.equal(buttons.filter((el) => elementText(el).includes('编辑视频（输入 / 参数）')).length, 1)
      buttons.find((el) => elementText(el).includes('生成视频')).props.onClick()
      assert.equal(calls.pop(), 'onRunNode')
    }
    const empty = FlowContextMenu({ ...props, canViewMedia: false, canRun: false })
    assert.equal(elements(empty).find((el) => el.props.role === 'menuitem' && elementText(el).includes('查看')).props.disabled, true)
  }
})

test('视频输入与参数在同一编辑器，旧参数弹窗不渲染且系统模型无 Token 表单', () => {
  const { videoEditorView } = logic('useVideoEditor')
  const models = [{ ref: 'platform:h3', source: 'platform', name: '系统 H3', protocol: 'autodl-minimax-h3', ready: true }]
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'platform:h3', video: { durationSec: 5, aspectRatio: '16:9', resolution: '768p' } }
  opts.runStates.n0 = { status: 'failed', output: '', error: '测试用生成失败原因' }
  const node = buildNodeViews(opts)[0]
  const flow = { imageEdges: [], nodes: [], videoReferencesFor: () => [], models: [], videoModels: models, runStatus: 'done', saving: false, instrAttachViews: [], instrNode: opts.nodes[0], instrNodeView: node, settingsNodeView: node }
  const Prompt = load(resolve(root, 'src/pages/storyboard-flow/components/TaskInstrDialog.tsx')).default
  const Parameters = load(resolve(root, 'src/pages/storyboard-flow/components/NodeSettingsPanel.tsx')).default
  const prompt = renderToString(React.createElement(Prompt, { flow }))
  assert.match(prompt, /视频任务编辑器/)
  assert.match(prompt, /任务输入内容/)
  assert.match(prompt, /本次生成未完成，请检查任务设置或联系本站客服/)
  assert.doesNotMatch(prompt, /测试用生成失败原因/)
  assert.match(prompt, /aria-label="任务消费：—"/)
  assert.equal((prompt.match(/aria-label="任务输入内容"/g) ?? []).length, 1)
  assert.doesNotMatch(prompt, /画面描述|风格与约束|本任务提示词|视频当前输入/)
  assert.doesNotMatch(prompt, /type="password"/)
  const parameters = renderToString(React.createElement(Parameters, { flow }))
  assert.equal(parameters, '')
  assert.match(prompt, /aria-label="视频模型"/)
  assert.match(prompt, /视频时长（秒）/)
  assert.match(prompt, /role="combobox" aria-label="视频生成模式"/)
  assert.doesNotMatch(prompt, /高级设置与补充资料/)
  assert.doesNotMatch(prompt, /无需在页面填写 Token/)
  assert.match(prompt, /任务消费/)
  assert.doesNotMatch(prompt.replaceAll('<!-- -->', ''), /添加输入|添加输出/)
  assert.match(prompt, /上传参考内容/)
  assert.doesNotMatch(prompt, /视频参数设置|保存参数/)
  assert.equal(videoEditorView(node, models).canGenerate, true)
  for (const durationSec of [-1, 1.5, 16, NaN]) assert.ok(videoEditorView({ ...node, video: { durationSec } }, models).parameterError)
  for (const durationSec of [0, 1, 5, 15]) assert.equal(videoEditorView({ ...node, video: { durationSec } }, models).parameterError, '')
  const old = videoEditorView({ ...node, video: { resolution: '720p' } }, models)
  assert.match(old.parameterError, /分辨率/)
  assert.equal(old.canGenerate, false)
  assert.ok(old.options.resolutionOptions.some((option) => option.value === '720p' && option.disabled))
  assert.equal(videoEditorView({ ...node, modelRef: '' }, models).canGenerate, false)
  assert.equal(videoEditorView({ ...node, runDisabled: true }, models).canGenerate, false)
  assert.equal(videoEditorView(node, [{ ...models[0], ready: false }]).canGenerate, false)
})

test('视频浮层保留单一输入，模型参数与消费位于底部且移除更多菜单', () => {
  const Editor = load(resolve(root, 'src/pages/storyboard-flow/components/VideoPromptDialog.tsx')).default
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'h3', video: { mode: 'omni' }, attachments: [] }
  opts.runStates.n0 = { status: 'idle', output: '' }
  const node = buildNodeViews(opts)[0]
  const models = [{ ref: 'h3', source: 'platform', name: '系统 H3', protocol: 'autodl-minimax-h3', ready: true }]
  const flow = { imageEdges: [], nodes: [], videoReferencesFor: () => [], videoModels: models }
  const html = renderToString(React.createElement(Editor, { node, flow }))
  assert.equal((html.match(/aria-label="任务输入内容"/g) ?? []).length, 1)
  assert.match(html, /aria-label="添加参考"/)
  assert.equal((html.match(/<details\b/g) ?? []).length, 3)
  assert.doesNotMatch(html, /<details\b[^>]*\bopen=|aria-modal="true"/)
  const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)?.[1] ?? ''
  for (const label of ['视频模型', '视频生成模式', '视频时长（秒）', '视频画面比例', '视频分辨率']) assert.ok(footer.includes(`aria-label="${label}"`))
  assert.doesNotMatch(html, /高级设置与补充资料/)
  assert.match(html, /aria-label="任务消费：—"/)
  assert.doesNotMatch(footer, />保存<|管理视频模型/)

})

test('参考图常驻横排，直接展示文件名且没有展开或隐藏菜单', () => {
  const Stack = load(resolve(root, 'src/pages/storyboard-flow/components/VideoReferenceStack.tsx')).default
  for (const count of [1, 2, 9]) {
    const refs = Array.from({ length: count }, (_, i) => ({ assetId: `ref-${i}`, name: `参考${i}.png`, thumb: `/asset/ref-${i}`, kind: 'img', source: '已上传', own: true }))
    const html = renderToString(React.createElement(Stack, { refs })).replaceAll('<!-- -->', '')
    assert.match(html, /role="region" aria-label="参考图列表" tabindex="0"/)
    assert.doesNotMatch(html, /inert=|aria-hidden=|aria-expanded=|展开|收起/)
    assert.doesNotMatch(html, /class="cover"|class="panel"|class="grid"/)
    assert.equal((html.match(/<img\b/g) ?? []).length, count, '每张图片只有一个常驻 DOM 实例')
    assert.equal((html.match(/<article\b/g) ?? []).length, count)
    assert.equal((html.match(/aria-label="移除参考图 /g) ?? []).length, count)
    assert.equal((html.match(/class="fileName"/g) ?? []).length, count)
  }
})

test('参考图列表保留稳定引用顺序，只允许重排本任务上传的图片', () => {
  const { referenceStackItems } = logic('useVideoReferenceStack')
  const refs = [
    { assetId: 'a', own: true }, { assetId: 'b', own: true },
    { assetId: 'upstream', own: false },
  ]
  const before = JSON.stringify(refs)
  const items = referenceStackItems(refs)
  assert.deepEqual(items.map(({ ref, index, canMoveBack, canMoveForward }) => [ref.assetId, index, canMoveBack, canMoveForward]), [
    ['a', 0, false, true], ['b', 1, true, false], ['upstream', 2, false, false],
  ])
  assert.equal(JSON.stringify(refs), before)
  assert.equal(items[0].ref, refs[0])
  assert.deepEqual(referenceStackItems([]), [])
  assert.equal(referenceStackItems([refs[0]])[0].canMoveForward, false)
})

test('上游参考图不提供移除或排序，连线只读输入不误导用户插入引用', () => {
  const Stack = load(resolve(root, 'src/pages/storyboard-flow/components/VideoReferenceStack.tsx')).default
  const refs = [{ assetId: 'upstream', name: '上游图片.png', thumb: '/asset/upstream', kind: 'img', source: '输入任务', own: false }]
  const html = renderToString(React.createElement(Stack, { refs, readOnly: true }))
  assert.match(html, /class="imagePick" disabled="" title="请在上游任务编辑输入"/)
  assert.match(html, /class="upstream">上游/)
  assert.match(html, /aria-label="参考图列表"/)
  assert.doesNotMatch(html, /aria-label="移除参考图 |aria-label="前移 |aria-label="后移 |点击图片引用/)
})

test('视频预览空态区分待生成、运行中和失败，不替换已有产物', () => {
  const { videoEditorView } = logic('useVideoEditor')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video' }
  for (const [status, text] of [['idle', '等待你的下一帧灵感'], ['queued', '视频正在生成中'], ['running', '视频正在生成中'], ['failed', '本次生成未完成']]) {
    opts.runStates.n0 = { status, output: '' }
    const view = videoEditorView(buildNodeViews(opts)[0], [])
    assert.equal(view.preview, undefined)
    assert.equal(view.previewPlaceholder, text)
  }
  opts.runStates.n0 = { status: 'done', output: '已有结果', outputAssetId: 'saved-video', outputMime: 'video/mp4' }
  const view = videoEditorView(buildNodeViews(opts)[0], [])
  assert.equal(view.preview.assetId, 'saved-video')
  assert.equal(view.preview.source, 'output')
})

test('嵌入式视频参数控件正确绑定当前任务、默认值与模型管理', () => {
  const Parameters = load(resolve(root, 'src/pages/storyboard-flow/components/VideoParameters.tsx')).default
  const { videoEditorView } = logic('useVideoEditor')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'h3', video: { mode: 'omni' } }
  const node = buildNodeViews(opts)[0]
  const models = [{ ref: 'h3', source: 'platform', name: '系统 H3', protocol: 'autodl-minimax-h3', ready: true }]
  const calls = []
  const flow = { updateVideoModelRef: (...args) => calls.push(['model', ...args]), updateVideoParams: (...args) => calls.push(['params', ...args]), openVideoModelDialog: (...args) => calls.push(['manage', ...args]) }
  const tree = elements(Parameters({ node, flow, view: videoEditorView(node, models) }))
  const change = (label, value) => {
    const el = tree.find((item) => item.props['aria-label'] === label)
    el.props.onChange(typeof el.type === 'function' ? value : { target: { value } })
  }
  change('视频模型', 'h3')
  change('视频时长（秒）', '8')
  change('视频分辨率', '1080p')
  change('随机种子', '123456')
  change('随机种子', '')
  change('视频时长（秒）', '')
  change('视频画面比例', '9:16')
  tree.find((el) => el.type === 'button' && elementText(el).includes('管理 / 添加模型')).props.onClick()
  assert.deepEqual(calls, [['model', 'n0', 'h3'], ['params', 'n0', { durationSec: 8 }], ['params', 'n0', { resolution: '1080p' }], ['params', 'n0', { seed: 123456 }], ['params', 'n0', { seed: null }], ['params', 'n0', { durationSec: 0 }], ['params', 'n0', { aspectRatio: '9:16' }], ['manage', 'n0']])
})

test('视频模型只展示名称，移除来源与服务商展示但保留真实引用和自定义名称', () => {
  const Parameters = load(resolve(root, 'src/pages/storyboard-flow/components/VideoParameters.tsx')).default
  const { videoEditorView } = logic('useVideoEditor')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'platform:AutoDL:h3', video: { mode: 'text' } }
  const node = buildNodeViews(opts)[0]
  const models = [
    { ref: 'platform:AutoDL:h3', name: 'AutoDL · minimax_h3_lightx2v_no_pic', model: 'minimax_h3_lightx2v_no_pic', source: 'platform', protocol: 'autodl-minimax-h3', ready: true },
    { ref: 'user:mine', name: '我的视频 · 专用模型', model: 'custom-id', source: 'user', ready: true },
    { ref: 'mock', name: '内置模拟（仅测试，不生成真实视频）', source: 'builtin', protocol: 'mock', ready: true },
  ]
  const original = JSON.stringify(models)
  const view = videoEditorView(node, models)
  assert.deepEqual(view.models.map((model) => model.label), ['MiniMax H3', '我的视频 · 专用模型'])
  assert.equal(view.modelNotice, '')
  const html = renderToString(React.createElement(Parameters, { node, flow: {}, view }))
  const picker = elements(Parameters({ node, flow: {}, view })).find((el) => el.props['aria-label'] === '视频模型')
  assert.equal(picker.props.value, 'platform:AutoDL:h3')
  assert.equal(picker.props.options.find((option) => option.value === picker.props.value).label, 'MiniMax H3')
  assert.match(html, /role="combobox" aria-label="视频模型"/)
  assert.match(html, /aria-selected="true"[^>]*>[\s\S]*?MiniMax H3/)
  assert.doesNotMatch(html, />平台<|>AutoDL ·|class="pill|无需在页面填写 Token/)
  assert.match(html, /管理 \/ 添加模型/)
  assert.equal(JSON.stringify(models), original)
})

test('视频模型菜单保留失效引用与未就绪原因，不自动切换模型', () => {
  const { videoEditorView } = logic('useVideoEditor')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'removed-model' }
  const node = buildNodeViews(opts)[0]
  const models = [{ ref: 'unready', source: 'user', name: '待配置模型', ready: false, configError: '缺少密钥' }, { ref: 'ready', source: 'user', name: '可用模型', ready: true }]
  const choices = videoEditorView(node, models).modelChoices
  assert.equal(choices.find((item) => item.value === node.modelRef).disabled, true)
  assert.equal(choices.find((item) => item.value === 'unready').description, '缺少密钥')
  assert.equal(choices.find((item) => item.value === 'unready').disabled, true)
  assert.equal(choices.find((item) => item.value === 'ready').disabled, false)
  assert.equal(node.modelRef, 'removed-model')
})

test('工作流菜单按 ID 区分同名工作流，并保留新建入口的原有回调', () => {
  const { workflowSelectOptions } = logic('flowSelect')
  const TopBar = load(resolve(root, 'src/pages/storyboard-flow/components/FlowTopBar.tsx')).default
  const choices = workflowSelectOptions([{ id: 'one', name: '同名' }, { id: 'two', name: '同名' }, { id: 'empty', name: '' }])
  assert.deepEqual(choices.map((item) => item.value), ['one', 'two', 'empty', '__new__'])
  assert.equal(choices[2].label, '未命名工作流')
  assert.equal(choices.at(-1).action, true)
  const calls = []
  const tree = elements(TopBar({ flow: { wfId: 'one', workflowChoices: choices, onWfSelect: (id) => calls.push(id) } }))
  const picker = tree.find((el) => el.props['aria-label'] === '切换工作流')
  picker.props.onChange('two')
  picker.props.onChange('__new__')
  assert.deepEqual(calls, ['two', '__new__'])
})

test('H3 三种工作流只显示模型名称，保留接口 ID、自定义名称与其他模型', () => {
  const { videoModelDisplayName, H3_PROTOCOL } = logic('videoModels')
  const { H3_MODES } = logic('videoModes')
  for (const mode of H3_MODES) {
    const model = { ref: `platform:AutoDL:${mode.workflow}`, name: `AutoDL · ${mode.workflow}`, model: mode.workflow, source: 'platform', protocol: H3_PROTOCOL }
    const original = JSON.stringify(model)
    assert.equal(videoModelDisplayName(model), 'MiniMax H3')
    assert.equal(videoModelDisplayName({ ...model, source: 'user', name: mode.workflow }), 'MiniMax H3')
    assert.equal(videoModelDisplayName({ ...model, source: 'user', name: '我的 H3 专用模型' }), '我的 H3 专用模型')
    assert.equal(JSON.stringify(model), original)
  }
  assert.equal(videoModelDisplayName({ source: 'platform', protocol: H3_PROTOCOL, model: 'future_model', name: '供应商 · future_model' }), 'future_model')
  assert.equal(videoModelDisplayName({ source: 'user', protocol: 'other', model: 'minimax_h3_lightx2v_no_pic', name: '其他模型' }), '其他模型')
})

test('视频模型与协议移除模拟入口，旧后端响应也不能重新添加或发起模拟', () => {
  const { selectableVideoModels, selectableVideoProtocols, videoModelDialogOptions, videoModelFormError, videoRunIssue, hasSystemVideoModel, H3_PROTOCOL } = logic('videoModels')
  const { videoEditorView } = logic('useVideoEditor')
  const legacy = [
    { ref: 'mock', name: '内置模拟', source: 'builtin', protocol: 'mock', ready: true },
    { ref: 'platform:demo:x', name: '旧平台模拟', source: 'platform', protocol: ' MOCK ', ready: true },
    { ref: 'user:demo', name: '旧自定义模拟', source: 'user', protocol: 'mock', ready: true },
  ]
  const real = { ref: 'platform:h3', name: 'MiniMax H3', source: 'platform', protocol: H3_PROTOCOL, ready: true }
  const source = [...legacy, real], before = JSON.stringify(source)
  assert.deepEqual(selectableVideoModels(source), [real])
  assert.deepEqual(selectableVideoProtocols(['mock', H3_PROTOCOL, ' MOCK ']), [H3_PROTOCOL])
  assert.equal(hasSystemVideoModel(legacy), false)
  const node = { ...buildNodeViews(fixture(1))[0], role: 'video', modelRef: 'mock', model: 'mock', video: {}, outputAssetId: 'old-gif' }
  const view = videoEditorView(node, source)
  assert.deepEqual(view.models.map((item) => item.ref), [real.ref])
  assert.equal(view.canGenerate, false)
  assert.match(view.modelNotice, /已移除/)
  assert.deepEqual(videoModelDialogOptions(source, [node], node.id).models.map((item) => item.ref), [real.ref])
  assert.deepEqual(selectableVideoModels(legacy), [])
  for (const model of legacy) {
    assert.match(videoRunIssue([{ ...node, model: model.ref }], [], source, node.id, 'single').message, /已移除/)
    assert.match(videoModelFormError({ id: 'old', name: '旧模型', model: 'demo', protocol: model.protocol, key: '', base: '' }), /已移除/)
  }
  assert.equal(node.outputAssetId, 'old-gif')
  assert.equal(JSON.stringify(source), before)
})

test('精简模型名称不隐藏缺失配置、失效模型和模拟生成提示', () => {
  const { videoEditorView } = logic('useVideoEditor')
  const node = { ...buildNodeViews(fixture(1))[0], modelRef: 'h3', video: {} }
  const unavailable = videoEditorView(node, [{ ref: 'h3', name: '模型', source: 'platform', protocol: 'autodl-minimax-h3', ready: false, configError: '系统 Token 未配置' }])
  assert.equal(unavailable.modelNotice, '系统 Token 未配置')
  assert.equal(unavailable.canGenerate, false)
  assert.match(videoEditorView(node, []).modelNotice, /已失效/)
  assert.match(videoEditorView({ ...node, modelRef: '' }, []).modelNotice, /尚未选择/)
  assert.match(videoEditorView(node, [{ ref: 'h3', protocol: 'mock', source: 'platform', ready: true }]).modelNotice, /内置模拟/)
})

test('视频基本参数在同一组中使用四个纯文字下拉菜单，默认值不改写已存参数', () => {
  const Parameters = load(resolve(root, 'src/pages/storyboard-flow/components/VideoParameters.tsx')).default
  const { videoEditorView } = logic('useVideoEditor')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'h3', video: { mode: 'omni' } }
  const node = buildNodeViews(opts)[0]
  const before = JSON.stringify(node.video)
  const models = [{ ref: 'h3', source: 'platform', protocol: 'autodl-minimax-h3', ready: true }]
  const tree = elements(Parameters({ node, flow: {}, view: videoEditorView(node, models) }))
  const group = tree.find((el) => el.props['aria-label'] === '视频基本参数')
  const selectors = elements(group).filter((el) => el.props.options && el.props['aria-label'])
  assert.deepEqual(selectors.map((el) => el.props['aria-label']), ['视频生成模式', '视频时长（秒）', '视频画面比例', '视频分辨率'])
  assert.equal(selectors[0].props.value, 'omni')
  assert.deepEqual(selectors[0].props.options.map((option) => option.label), ['全能参考', '首尾帧'])
  assert.ok(selectors.slice(1).every((el) => el.props.value === ''))
  assert.equal(elements(group).filter((el) => ['input', 'svg', 'button'].includes(el.type)).length, 0)
  assert.deepEqual(selectors[2].props.options.map((option) => option.label), ['16:9', '9:16', '1:1'])
  assert.equal(JSON.stringify(node.video), before)
})

test('参数卡使用可访问的自定义下拉，选项默认隐藏并保留无效历史项', () => {
  const Select = load(resolve(root, 'src/pages/storyboard-flow/components/VideoParameterSelect.tsx')).default
  const options = [{ value: '', label: '默认' }, { value: '768p', label: '768p' }, { value: '720p', label: '720p（不支持）', disabled: true }]
  const html = renderToString(React.createElement(Select, { label: '分辨率', 'aria-label': '视频分辨率', value: '720p', options, align: 'end' }))
  assert.match(html, /role="combobox" aria-label="视频分辨率" aria-haspopup="listbox" aria-expanded="false"/)
  assert.match(html, /role="listbox" aria-label="分辨率选项" hidden="" inert="" aria-hidden="true"/)
  assert.match(html, /aria-invalid="true"/)
  assert.match(html, /role="option" tabindex="-1" aria-selected="true" aria-disabled="true" disabled=""/)
  assert.match(html, /data-state="closed"/)
  assert.doesNotMatch(html, /class="chevron"/)
  assert.doesNotMatch(html, /<select|data-shape/)
})

test('紧凑参数菜单保留进出场动画，收起阶段不允许误选且支持减少动态效果', () => {
  const css = readFileSync(resolve(root, 'src/pages/storyboard-flow/styles/videoParameterSelect.module.css'), 'utf8')
  const view = readFileSync(resolve(root, 'src/pages/storyboard-flow/components/VideoParameterSelect.tsx'), 'utf8')
  assert.match(css, /min-height: 36px/)
  assert.match(css, /@keyframes menuEnter/)
  assert.match(css, /@keyframes menuExit/)
  assert.match(css, /data-state='closing'[^}]*pointer-events: none/)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(view, /hidden=\{phase === 'closed'\} inert=\{!open\}/)
  assert.match(view, /onAnimationEnd=\{finishAnimation\}/)
})

test('参数菜单键盘移动跳过禁用项，并支持首尾循环与空列表', () => {
  const { nextParameterOption } = logic('useVideoParameterSelect')
  const options = [{ value: '' }, { value: 'bad', disabled: true }, { value: 'a' }, { value: 'b' }]
  assert.equal(nextParameterOption(options, -1, 1), 0)
  assert.equal(nextParameterOption(options, 0, 1), 2)
  assert.equal(nextParameterOption(options, 2, -1), 0)
  assert.equal(nextParameterOption(options, 3, 1), 0)
  assert.equal(nextParameterOption(options, 0, -1), 3)
  assert.equal(nextParameterOption([], -1, 1), -1)
  assert.equal(nextParameterOption([{ disabled: true }], 0, 1), -1)
})

test('时长下拉随 H3 模式限制变化，历史越界值可见但不允许重新选择', () => {
  const { videoDurationOptions, videoNodeOptions } = logic('videoModels')
  const models = [{ ref: 'h3', protocol: 'autodl-minimax-h3', model: 'minimax_h3_lightx2v_no_pic' }]
  for (const [mode, max] of [['text', 15], ['omni', 10], ['frames', 15]]) {
    const options = videoNodeOptions(models, 'h3', { mode }).durationOptions
    assert.equal(options.length, max)
    assert.equal(options[0].value, '1')
    assert.equal(options.at(-1).value, String(max))
    assert.ok(options.every((option) => !option.disabled))
  }
  for (const value of [-1, 1.5, 16]) {
    const original = videoDurationOptions(value, 15).find((option) => option.value === String(value))
    assert.equal(original.disabled, true)
  }
  assert.equal(videoDurationOptions(60).find((option) => option.value === '60').disabled, false)
  assert.equal(videoDurationOptions(0, 10).length, 10)
})

test('任务指令与正文分离，旧正文兼容回落且编辑正文不清空指令', () => {
  const { standaloneInput, inputPatch } = logic('taskInput')
  const node = { instructions: '旧约束', instr: '旧描述', input: '  输入\n' }
  assert.equal(standaloneInput(node), '  输入\n')
  assert.equal(standaloneInput({ instructions: '隐藏指令', instr: '旧正文', input: '' }), '旧正文')
  assert.equal(standaloneInput({ instructions: '隐藏指令', instr: '', input: '' }), '')
  const saved = { ...node, ...inputPatch('新的输入\n') }
  assert.equal(saved.instructions, '旧约束')
  assert.equal(saved.instr, '')
  assert.equal(standaloneInput(saved), '新的输入\n')
  assert.equal(standaloneInput({ ...node, ...inputPatch('') }), '')
})

test('文本任务顶部上游引用按连线顺序展示，去重并排除图片/媒体节点', () => {
  const { upstreamTextReferences, upstreamTextPreview } = logic('upstreamTextReferences')
  const target = { id: 'target' }
  const sources = [
    { id: 'first', title: '  第一段  ', role: 'work' },
    { id: 'image', title: '人物参考图', role: 'image' },
    { id: 'second', title: '', role: 'universal' },
    { id: 'media', title: '视频素材', mediaDisplayOnly: true, role: 'video' },
    { id: 'first', title: '重复的第一段', role: 'work' },
    target,
  ]
  const states = {
    first: { status: 'done', output: ' 第一段输出\n保留换行 ', outputTruncated: true },
    second: { status: 'running', output: '' },
  }
  const before = structuredClone(sources)
  const refs = upstreamTextReferences(target, sources, states)
  assert.deepEqual(refs, [
    { id: 'first', title: '第一段', text: ' 第一段输出\n保留换行 ', status: 'done', ready: true, truncated: true },
    { id: 'second', title: '上游任务', text: '', status: 'running', ready: false, truncated: false },
  ])
  assert.deepEqual(sources, before)
  assert.equal(upstreamTextPreview('  第一行\n\n第二行  '), '第一行 第二行')
  assert.equal(upstreamTextPreview('abcdefghij', 6), 'abcde…')
})

test('节点视图把文字上游引用单独暴露给编辑器顶部，不丢失多上游顺序', () => {
  const opts = fixture(4)
  opts.nodes[1] = { ...opts.nodes[1], role: 'image', attachments: [{ assetId: 'image-1', name: '参考图.png', kind: 'img' }] }
  opts.nodes[2] = { ...opts.nodes[2], role: 'video', mediaDisplayOnly: true }
  opts.nodes[3] = { ...opts.nodes[3], role: 'work' }
  opts.nodeById = new Map(opts.nodes.map((node) => [node.id, node]))
  opts.upstreamIdsByNode.set('n3', ['n0', 'n1', 'n2', 'n0'])
  opts.runStates.n0 = { ...opts.runStates.n0, status: 'done', output: '第一上游输出' }
  opts.runStates.n2 = { ...opts.runStates.n2, status: 'running', output: '视频不会作为文本上游' }
  const view = buildNodeViews({ ...opts, selected: 'n3', settingsOpen: true }).find((item) => item.id === 'n3')
  assert.deepEqual(view.upstreamTextReferences?.map((item) => [item.id, item.title, item.text]), [['n0', '任务0', '第一上游输出']])
  assert.equal(view.hasUpstreamInput, true)
})

test('上游文字卡片位于正文编辑器之前，并可在光标处插入任务 @ 引用', () => {
  const Stack = load(resolve(root, 'src/pages/storyboard-flow/components/UpstreamTextStack.tsx')).default
  const calls = []
  const node = {
    id: 'target',
    inputReadOnly: false,
    upstreamTextReferences: [
      { id: 'a', title: '剧本段落 A', text: '第一段输出，'.repeat(40), status: 'done', ready: true, truncated: false },
      { id: 'b', title: '剧本段落 B', text: '', status: 'running', ready: false, truncated: false },
    ],
  }
  const flow = {
    preserveInputSelection() {},
    insertUpstreamRef(nodeId, sourceId) { calls.push([nodeId, sourceId]) },
  }
  const tree = Stack({ node, flow, compact: true })
  const html = renderToString(React.createElement(Stack, { node, flow, compact: true }))
  assert.match(html, /aria-label="上游文字输入"/)
  assert.match(html, /剧本段落 A/)
  assert.match(html, /剧本段落 B/)
  assert.match(html, /@ 引用/)
  assert.match(html, /生成中/)
  assert.match(html, /…/)
  const buttons = elements(tree).filter((item) => item.type === 'button')
  assert.equal(buttons.length, 2)
  buttons[1].props.onClick()
  assert.deepEqual(calls, [['target', 'b']])
})

test('文本任务上游图片仍可用 @ 记号引用，顶部摘要不改写正文记号', () => {
  const { refTextToHtml } = logic('refInput')
  const token = '{{图片:upstream:人物 原图.png}}'
  const html = refTextToHtml(`请保持人物一致 ${token}`, [{
    nodeId: 'upstream', name: '人物 原图.png', kind: 'img', thumb: '/asset/upstream', token,
  }])
  assert.match(html, /class="att-ref"/)
  assert.match(html, /data-token="\{\{图片:upstream:人物 原图\.png\}\}"/)
  assert.match(html, /data-thumb="\/asset\/upstream"/)
  assert.match(html, /请保持人物一致/)
})

test('上游任务 @ 记号渲染为独立引用卡片并保留节点 ID', () => {
  const { refTextToHtml } = logic('refInput')
  const token = '{{任务:upstream:剧本段落 A}}'
  const html = refTextToHtml(`请参考 ${token}`, [{
    nodeId: 'upstream', name: '剧本段落 A', kind: '任务', thumb: '', token,
  }])
  assert.match(html, /class="att-ref"/)
  assert.match(html, /data-token="\{\{任务:upstream:剧本段落 A\}\}"/)
  assert.match(html, /class="ref-kind">任务/)
  assert.match(html, /class="ref-name">剧本段落 A/)
})

test('全部任务输入编辑器只显示一个正文区域，文字任务保留本块编辑', () => {
  const Editor = load(resolve(root, 'src/pages/storyboard-flow/components/TaskInstrDialog.tsx')).default
  const Settings = load(resolve(root, 'src/pages/storyboard-flow/components/NodeSettingsPanel.tsx')).default
  for (const role of ['input', 'output', 'work', 'universal', 'video']) {
    const opts = fixture(2)
    opts.nodes[1] = { ...opts.nodes[1], role, io: role === 'input' || role === 'output' }
    opts.instrNodeId = 'n1'; opts.selected = 'n1'; opts.settingsOpen = true
    opts.runStates.n0.output = ' 上游正文\n保持换行'
    const node = buildNodeViews(opts)[1]
    const flow = { imageEdges: [], nodes: [], videoReferencesFor: () => [], models: [], settingsModelChoices: [], videoModels: [], instrAttachViews: [], instrNode: opts.nodes[1], instrNodeView: node, settingsNodeView: node }
    for (const Component of role === 'video' ? [Editor] : [Settings]) {
      const html = renderToString(React.createElement(Component, { flow }))
      assert.equal((html.match(/aria-label="任务输入内容"/g) ?? []).length, 1, role)
      if (role === 'video') {
        assert.match(html, /contenteditable="true"/i)
        assert.ok(html.includes(opts.runStates.n0.output.replaceAll('\n', '<br>')), role)
      } else if (role === 'work' || role === 'universal') {
        assert.match(html, /contenteditable="true"/i)
        assert.match(html, /上游文字输入/)
        assert.ok(html.includes(opts.runStates.n0.output.replace(/\s+/g, ' ').trim()), role)
      } else {
        assert.match(html, /aria-readonly="true"/i)
        assert.doesNotMatch(html, /contenteditable="true"/i)
        assert.ok(html.includes(opts.runStates.n0.output.replace(/\s+/g, ' ').trim()), role)
      }
      assert.doesNotMatch(html, /画面描述|风格与约束|本任务提示词/i)
    }
  }
})

test('画布输入块与视频同尺寸并保留摘要，统一编辑器读取完整正文', () => {
  const opts = fixture(1)
  const text = '长正文\\n'.repeat(500) + '结尾不能丢失'
  opts.nodes[0] = { ...opts.nodes[0], role: 'input', io: true, instructions: '', instr: '', input: text }
  let node = buildNodeViews(opts)[0]
  assert.equal(node.width, 236)
  assert.equal(node.height, 236 * 9 / 16)
  assert.ok(node.inputContent.length < 200)
  opts.selected = 'n0'; opts.settingsOpen = true; opts.inputNodeId = 'n0'
  node = buildNodeViews(opts)[0]
  assert.equal(node.inputContent, text)
  const Card = load(resolve(root, 'src/pages/storyboard-flow/components/NodeCard.tsx')).default
  const html = renderToString(React.createElement(Card, { node, actions: { nodeElRef: () => () => {} }, compact: false }))
  assert.doesNotMatch(html, /contenteditable|role="textbox"|data-inline-input/i)
  assert.doesNotMatch(html, /仅运行当前任务块|打开任务编辑器/)
})

test('统一任务窗口包含一个输入编辑器及参数附件，只有一个编辑入口', () => {
  const Panel = load(resolve(root, 'src/pages/storyboard-flow/components/NodeSettingsPanel.tsx')).default
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'input', io: true, attachments: [{ assetId: 'a', kind: 'doc', name: '资料.txt' }] }
  const node = buildNodeViews(opts)[0]
  const flow = { imageEdges: [], nodes: opts.nodes, settingsNodeView: node, inputAttachViews: node.attachments }
  const html = renderToString(React.createElement(Panel, { flow, setEditorEl() {} }))
  assert.equal((html.match(/role="region"/g) ?? []).length, 1)
  assert.equal((html.match(/role="textbox"/g) ?? []).length, 1)
  assert.match(html, /contenteditable="true"/i)
  assert.match(html, /任务消费/)
  assert.doesNotMatch(html, /输入.*输出接口/)
  assert.match(html, /插入引用 资料.txt/)
  assert.match(html, /移除附件 资料.txt/)
  assert.match(html, /aria-label="任务消费：—"/)
  assert.match(html, /运行当前任务/)
  assert.match(html, /aria-label="展开任务输入框"/)
  assert.match(html, /从画布选择/)
  assert.doesNotMatch(html, /aria-label="执行模型"/)
  const page = readFileSync(resolve(root, 'src/pages/storyboard-flow/index.tsx'), 'utf8')
  assert.doesNotMatch(page, /<InputDialog|onEditInput|inlineInputEditor/)
})

test('文本任务用量显示实际消耗的 Token', () => {
  const Panel = load(resolve(root, 'src/pages/storyboard-flow/components/NodeSettingsPanel.tsx')).default
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'work', io: false }
  const node = buildNodeViews(opts)[0]
  const html = renderToString(React.createElement(Panel, { flow: { nodes: opts.nodes, settingsNodeView: node, inputAttachViews: [], settingsModelChoices: [] }, setEditorEl() {} }))
  assert.match(html, /aria-label="任务消费：费用未返回，10 token"/)
  assert.match(html, /<small>10 token<\/small>/)
})

test('任务底栏移除历史按钮，输出通过画布结果入口访问', () => {
  const Panel = load(resolve(root, 'src/pages/storyboard-flow/components/NodeSettingsPanel.tsx')).default
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'input', io: true }
  const view = buildNodeViews(opts)[0]
  for (const output of ['', '仅在展开历史面板后展示的完整输出']) {
    const node = { ...view, output, outputUrl: output ? '/asset/history-image' : '', outputMime: 'image/png' }
    const html = renderToString(React.createElement(Panel, { flow: { nodes: opts.nodes, settingsNodeView: node, inputAttachViews: [] }, setEditorEl() {} }))
    const header = html.match(/<footer[\s\S]*?<\/footer>/)?.[0] ?? ''
    assert.doesNotMatch(header, /aria-label="历史输出"/)
    assert.equal((html.match(/aria-label="历史输出"/g) ?? []).length, 0)
    assert.doesNotMatch(html, /上次输出|仅在展开历史面板后展示|history-image|aria-label="历史输出内容"/)
  }
})

test('独立查看窗口支持视频播放控件、图片与多媒体翻页', () => {
  const MediaViewer = load(resolve(root, 'src/pages/storyboard-flow/components/MediaViewer.tsx')).default
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', attachments: [{ assetId: 'clip2', name: '第二段', kind: 'video' }] }
  opts.runStates.n0 = { ...opts.runStates.n0, outputAssetId: 'clip1', outputMime: 'video/mp4' }
  const html = renderToString(React.createElement(MediaViewer, { node: buildNodeViews(opts)[0], onClose: () => {}, onEdit: () => {} }))
  assert.match(html, /<dialog\b/)
  assert.match(html, /<video\b[^>]*controls=""/)
  assert.match(html, /查看下一项/)
  assert.match(html, /关闭媒体预览/)
  opts.nodes[0] = { ...opts.nodes[0], role: 'image', attachments: [{ assetId: 'image', name: '大图', kind: 'img' }] }
  const imageHtml = renderToString(React.createElement(MediaViewer, { node: buildNodeViews(opts)[0], onClose: () => {}, onEdit: () => {} }))
  assert.match(imageHtml, /<img\b[^>]*src="\/asset\/image"/)
  assert.doesNotMatch(imageHtml, /<video\b/)
})

test('图片节点随原图比例改变高度：横长图无上下留白，竖图和方图比例正确', () => {
  const { imageNodeSize, IMAGE_BORDER_W } = logic('graph')
  for (const natural of [{ width: 1400, height: 210 }, { width: 900, height: 1600 }, { width: 1000, height: 1000 }]) {
    const size = imageNodeSize(natural)
    const contentWidth = size.width - 2 * IMAGE_BORDER_W
    const contentHeight = size.height - 2 * IMAGE_BORDER_W
    assert.equal(size.width, 236)
    assert.ok(Math.abs(contentHeight / contentWidth - natural.height / natural.width) < 1e-10)
  }
  assert.ok(imageNodeSize({ width: 1400, height: 210 }).height < 60, '横长截图不应留在 160px 高的旧容器里')
  assert.ok(imageNodeSize({ width: 900, height: 1600 }).height > 360)
  for (const invalid of [undefined, { width: 0, height: 100 }, { width: -1, height: 100 }, { width: NaN, height: 100 }, { width: 100, height: Infinity }]) {
    assert.deepEqual(imageNodeSize(invalid), { width: 236, height: 236 * 9 / 16 })
  }
})

test('图片加载后更新卡片几何，复制/重挂载复用尺寸，换图和移除不沿用旧比例', () => {
  const { equalNodeCard } = logic('useNodeCard')
  const opts = fixture(2)
  opts.nodes[0] = { ...opts.nodes[0], role: 'image', io: true, attachments: [{ assetId: 'wide', kind: 'img', name: '横图' }] }
  opts.imageSizes = new Map()
  const actions = {}
  const before = { node: buildNodeViews(opts)[0], actions, compact: false }
  assert.equal(before.node.height, 236 * 9 / 16)
  opts.imageSizes.set('wide', { width: 1400, height: 210 })
  const loaded = buildNodeViews(opts)[0]
  assert.ok(Math.abs(loaded.height - ((loaded.width - 2) * 210 / 1400 + 2)) < 0.000001)
  assert.equal(equalNodeCard(before, { node: loaded, actions, compact: false }), false)
  opts.nodes[1] = { ...opts.nodes[0], id: 'copy', x: 500 }
  assert.equal(buildNodeViews(opts)[1].height, loaded.height)
  opts.nodes[0] = { ...opts.nodes[0], attachments: [{ assetId: 'portrait', kind: 'img', name: '竖图' }] }
  assert.equal(buildNodeViews(opts)[0].height, 236 * 9 / 16)
  opts.imageSizes.set('portrait', { width: 900, height: 1600 })
  assert.ok(buildNodeViews(opts)[0].height > loaded.height)
  opts.nodes[0] = { ...opts.nodes[0], attachments: [] }
  assert.equal(buildNodeViews(opts)[0].height, 236 * 9 / 16)
})

test('图片加载回调读取解码尺寸，不读取被画布缩放的屏幕尺寸', async () => {
  const { useMediaPreview } = logic('useMediaPreview')
  const { useNodeCard } = logic('useNodeCard')
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'image', attachments: [{ assetId: 'wide', kind: 'img', name: '横图' }] }
  let handlers
  const sizes = []
  function Probe() {
    const card = useNodeCard(buildNodeViews(opts)[0], { onImageSize: (...args) => sizes.push(args), nodeElRef: () => () => {} })
    handlers = useMediaPreview(card.onNaturalSize, false, { assetId: 'wide', url: '/asset/wide', name: 'wide', kind: 'image', source: 'attachment' }, true)
    return null
  }
  renderToString(React.createElement(Probe))
  await handlers.onImageLoad({ currentTarget: { decode: async () => {}, isConnected: true, naturalWidth: 512, naturalHeight: 288, width: 303, height: 170, getBoundingClientRect: () => { throw new Error('不能按屏幕缩放后的尺寸计算') } } })
  assert.deepEqual(sizes, [['wide', 512, 288]])
})

test('变高/变矮后的图片节点连线、拖线、居中与框选使用实际尺寸', () => {
  const { edgePath, edgePathTo, edgeBounds, nodeCenter, overlapsBox } = logic('graph')
  const wide = { x: 10, y: 20, width: 204, height: 56 }
  const portrait = { x: 500, y: 100, width: 204, height: 430 }
  assert.match(edgePath(wide, portrait), /^M214 48 /)
  assert.match(edgePath(wide, portrait), /491 315$/)
  assert.match(edgePathTo(portrait, 900, 800), /^M704 315 /)
  assert.equal(edgeBounds(wide, portrait).bottom, 530)
  assert.deepEqual(nodeCenter(portrait), { x: 602, y: 315 })
  assert.equal(overlapsBox(portrait, { left: 510, right: 520, top: 480, bottom: 490 }), true, '框选竖图下半部仍应选中')
  assert.equal(overlapsBox(wide, { left: 20, right: 30, top: 100, bottom: 120 }), false, '旧固定高度中的空白区域不能再命中')
  assert.match(edgePath({ x: 0, y: 0 }, { x: 400, y: 0 }), /^M204 80 /, '普通任务保持默认锚点')
})

test('竖图部分可见时不被裁掉，横长图的旧空白区域不再占据视口', () => {
  const { intersects } = logic('useCanvasWindow')
  const viewport = { x: 0, y: 400, width: 600, height: 400, zoom: 1 }
  assert.equal(intersects({ x: 100, y: 0, width: 204, height: 600 }, viewport, 0), true)
  assert.equal(intersects({ x: 100, y: 300, width: 204, height: 56 }, viewport, 0), false)
})

test('所有任务类型支持默认、多个命名及关闭接口，空数组不会恢复默认', () => {
  const { nodePorts } = logic('nodePorts')
  for (const role of ['input', 'output', 'work', 'universal', 'image', 'video']) {
    assert.deepEqual(nodePorts({ role }, 'input'), [{ id: 'input', name: '输入' }])
    assert.deepEqual(nodePorts({ role, outputs: null }, 'output'), [{ id: 'output', name: '输出' }])
    assert.deepEqual(nodePorts({ role, inputs: [] }, 'input'), [])
    const opts = fixture(1)
    opts.nodes[0] = { ...opts.nodes[0], role, inputs: [{ id: 'text', name: '正文' }, { id: 'reference', name: '参考图' }], outputs: [] }
    const view = buildNodeViews(opts)[0]
    assert.equal(view.inputPorts.length, 2)
    assert.equal(view.outputPorts.length, 0)
    assert.equal(view.inputPorts[1].offset, view.inputPorts[0].offset)
  }
})

test('接口连线绑定具体来源，删除接口只删除相关连线，兼容旧端点', () => {
  const { portConnections, withoutPortEdges, duplicatePortEdge, upstreamNodeIndex } = logic('nodePorts')
  const nodes = [
    { id: 'a', title: '上游', outputs: [{ id: 'one', name: '正文' }, { id: 'two', name: '副本' }] },
    { id: 'b', title: '下游', inputs: [{ id: 'main', name: '主输入' }, { id: 'ref', name: '参考输入' }] },
  ]
  const edges = [{ from: 'a', to: 'b' }, { from: 'a', to: 'b', fromPort: 'two', toPort: 'ref' }]
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const connections = portConnections(byId, edges)
  assert.deepEqual(connections.inputs.get('b').get('ref'), ['上游 · 副本'])
  assert.deepEqual(connections.outputs.get('a').get('one'), ['下游 · 主输入'])
  assert.deepEqual(withoutPortEdges(nodes, edges, 'b', 'input', 'main'), [edges[1]])
  assert.deepEqual(withoutPortEdges(nodes, edges, 'a', 'output', 'two'), [edges[0]])
  assert.equal(duplicatePortEdge(byId, edges, { from: 'a', to: 'b', fromPort: 'one', toPort: 'main' }), true)
  assert.equal(duplicatePortEdge(byId, edges, { from: 'a', to: 'b', fromPort: 'one', toPort: 'ref' }), false)
  assert.deepEqual(upstreamNodeIndex(edges).get('b'), ['a'], '同一上游只汇聚一次')
})

test('左右连线和虚影使用实际侧边中心，旧接口汇聚到同一锚点', () => {
  const { nodePortViews } = logic('nodePorts')
  const { edgePath, edgePathTo } = logic('graph')
  const a = { x: 0, y: 100, width: 204, height: 30, ...nodePortViews({}, { width: 204, height: 30 }) }
  const b = { x: 400, y: 200, width: 204, height: 160, ...nodePortViews({}, { width: 204, height: 160 }) }
  assert.match(edgePath(a, b, undefined, undefined, 'left', 'right'), /^M0 115 .*613 280$/)
  assert.match(edgePathTo(a, 900, 500, undefined, 'left'), /^M0 115 /)
  assert.match(edgePath(a, b), /^M204 115 .*391 280$/)
})


test('左右连接点均可左键拖线，右键不会发起连线', () => {
  const { useNodePort } = logic('useNodePort')
  const calls = []
  let input, output
  function Probe() {
    input = useNodePort('b', { id: 'in', name: '参考', offset: 50, connections: [] }, 'input', (...args) => calls.push(args))
    output = useNodePort('a', { id: 'out', name: '结果', offset: 50, connections: [] }, 'output', (...args) => calls.push(args))
    return null
  }
  renderToString(React.createElement(Probe))
  let stopped = 0
  const event = { button: 0, stopPropagation: () => stopped++ }
  input.onMouseDown(event)
  assert.equal(calls.length, 1)
  output.onMouseDown({ ...event, button: 2 })
  assert.equal(calls.length, 1, '右键留给菜单')
  output.onMouseDown(event)
  assert.deepEqual(calls[1], [event, 'a', 'out'])
  assert.equal(stopped, 3)
})

test('任务编辑器展示接口配置与连接来源，不提供添加入口并绑定正确的删改对象', () => {
  const NodePortSettings = load(resolve(root, 'src/pages/storyboard-flow/components/NodePortSettings.tsx')).default
  const opts = fixture(1)
  const node = buildNodeViews(opts)[0]
  node.inputPorts[0].connections = ['上一任务 · 正文输出']
  const calls = []
  const props = { node, onRename: (...args) => calls.push(['rename', ...args]), onRemove: (...args) => calls.push(['remove', ...args]), onSideChange: (...args) => calls.push(['side', ...args]) }
  const tree = NodePortSettings(props)
  const lists = elements(tree).filter((el) => el.props.ports && el.props.direction)
  for (const list of lists) {
    const contents = list.type(list.props)
    const row = elements(contents).find((el) => el.props.port)
    row.props.onRename('新接口')
    row.props.onSideChange('top')
    row.props.onRemove()
  }
  assert.deepEqual(calls, [
    ['rename', 'n0', 'input', 'input', '新接口'], ['side', 'n0', 'input', 'input', 'top'], ['remove', 'n0', 'input', 'input'],
    ['rename', 'n0', 'output', 'output', '新接口'], ['side', 'n0', 'output', 'output', 'top'], ['remove', 'n0', 'output', 'output'],
  ])
  const html = renderToString(tree).replace(/<!-- -->/g, '')
  assert.match(html, /上一任务 · 正文输出/)
  assert.doesNotMatch(html, /添加输入/)
  assert.doesNotMatch(html, /添加输出/)
  for (const side of ['left', 'right', 'top', 'bottom']) assert.match(html, new RegExp(`value="${side}"`))
})

test('视频接口名称下拉按输入输出分组，保留并去重已有自定义名称', () => {
  const { portNameOptions, CUSTOM_PORT_NAME } = logic('usePortNamePicker')
  const options = portNameOptions('input', [{ name: '参考图片' }, { name: '参考图片' }, { name: '输入1' }], '旧自定义名称')
  assert.equal(options.filter((item) => item.label === '参考图片').length, 1)
  assert.equal(options.filter((item) => item.label === '输入1').length, 1)
  assert.equal(options.find((item) => item.label === '旧自定义名称').value, 'name:旧自定义名称')
  assert.ok(options.some((item) => item.label === '输入8'))
  assert.equal(options.some((item) => item.label.startsWith('输出')), false)
  const output = portNameOptions('output', [], CUSTOM_PORT_NAME)
  assert.ok(output.some((item) => item.label === '输出'))
  assert.ok(output.some((item) => item.label === '输出8'))
  assert.notEqual(output.find((item) => item.label === CUSTOM_PORT_NAME).value, CUSTOM_PORT_NAME)
})

test('任务和视频编辑器不再暴露输入输出接口设置', () => {
  const Panel = load(resolve(root, 'src/pages/storyboard-flow/components/NodeSettingsPanel.tsx')).default
  const { VideoAdvancedSettings } = load(resolve(root, 'src/pages/storyboard-flow/components/VideoParameters.tsx'))
  const { videoEditorView } = logic('useVideoEditor')
  const opts = fixture(1), node = buildNodeViews(opts)[0]
  const video = renderToString(React.createElement(VideoAdvancedSettings, { node, flow: {}, view: videoEditorView(node, []) }))
  assert.doesNotMatch(video, /输入接口|输出接口|连接点位置/)
  for (const role of ['input', 'output', 'work', 'universal']) {
    const html = renderToString(React.createElement(Panel, { flow: { nodes: opts.nodes, settingsNodeView: { ...node, role }, models: [], settingsModelChoices: [] }, setEditorEl() {} }))
    assert.doesNotMatch(html, /输入接口|输出接口|连接点位置/)
  }
})


test('所有任务只有左右两个可视连接点，兼容旧多接口及上下位置', () => {
  for (const role of ['input', 'output', 'work', 'universal', 'image', 'video']) {
    const opts = fixture(1)
    opts.nodes[0] = { ...opts.nodes[0], role, inputs: [{ id: 'a', name: '旧输入', side: 'top' }], outputs: [{ id: 'b', name: '旧输出', side: 'bottom' }] }
    const view = buildNodeViews(opts)[0]
    assert.deepEqual(view.canvasPorts.map(p => p.side), ['left', 'right'])
    assert.equal(view.inputPorts[0].side, 'left')
    assert.equal(view.outputPorts[0].side, 'right')
    assert.equal(view.inputPorts[0].id, 'a')
    assert.equal(view.outputPorts[0].id, 'b')
  }
})


test('左右任意组合的连线按接口法线进出，箭头留在输入外侧，裁剪覆盖全部曲线', () => {
  const { portAnchor, edgePath, edgeBounds } = logic('graph')
  const normals = { left: [-1, 0], right: [1, 0] }
  const offset = 39
  function expected(box, side) {
    return side === 'left' ? [box.x, box.y + offset] : side === 'right' ? [box.x + box.width, box.y + offset] : side === 'top' ? [box.x + offset, box.y] : [box.x + offset, box.y + box.height]
  }
  for (const fromSide of Object.keys(normals)) for (const toSide of Object.keys(normals)) {
    const a = { x: -100, y: 170, width: 204, height: 160, outputPorts: [{ id: 'out', side: fromSide, offset }] }
    const b = { x: 230, y: -150, width: 204, height: 160, inputPorts: [{ id: 'in', side: toSide, offset }] }
    const [nx, ny] = normals[fromSide]; const [tx, ty] = normals[toSide]
    const [ax, ay] = expected(a, fromSide); const [bx, by] = expected(b, toSide)
    assert.deepEqual(portAnchor(a, 'output', 'out'), { x: ax, y: ay, nx, ny })
    const values = edgePath(a, b, 'out', 'in').match(/-?\d+(?:\.\d+)?/g).map(Number)
    const [x1, y1, c1x, c1y] = values
    const [c2x, c2y, x2, y2] = values.slice(-4)
    assert.deepEqual([x1, y1], [ax, ay])
    assert.deepEqual([x2, y2], [bx + tx * 9, by + ty * 9])
    assert.ok((c1x - x1) * nx + (c1y - y1) * ny > 0)
    assert.equal((c1x - x1) * ny - (c1y - y1) * nx, 0)
    assert.ok((c2x - x2) * tx + (c2y - y2) * ty > 0)
    assert.equal((c2x - x2) * ty - (c2y - y2) * tx, 0)
    const bounds = edgeBounds(a, b, 'out', 'in')
    for (let j = 2; j < values.length; j += 6) {
      const [sx, sy] = values.slice(j - 2, j), [ax, ay, bx, by, ex, ey] = values.slice(j, j + 6)
      for (let i = 0; i <= 100; i++) {
        const t = i / 100, u = 1 - t
        const x = u ** 3 * sx + 3 * u ** 2 * t * ax + 3 * u * t ** 2 * bx + t ** 3 * ex
        const y = u ** 3 * sy + 3 * u ** 2 * t * ay + 3 * u * t ** 2 * by + t ** 3 * ey
        assert.ok(x >= bounds.left - .001 && x <= bounds.right + .001 && y >= bounds.top - .001 && y <= bounds.bottom + .001)
      }
    }
  }
})

test('左右任意组合自动判断方向，补全空逻辑接口且不修改原图', () => {
  const { connectCanvasNodes } = logic('canvasConnections')
  const nodes = [{ id: 'a', inputs: [], outputs: [] }, { id: 'b', inputs: [], outputs: [] }]
  for (const fromSide of ['left', 'right']) for (const toSide of ['left', 'right']) {
    const result = connectCanvasNodes(nodes, [], 'a', 'b', fromSide, toSide)
    assert.deepEqual(result.edges[0], { from: 'a', to: 'b', fromPort: 'output', toPort: 'input', fromSide, toSide })
    assert.equal(result.nodes[0].outputs[0].id, 'output')
    assert.equal(result.nodes[1].inputs[0].id, 'input')
    assert.match(connectCanvasNodes(result.nodes, result.edges, 'b', 'a', toSide, fromSide).error, /环路/)
    assert.match(connectCanvasNodes(result.nodes, result.edges, 'a', 'b', fromSide, toSide).error, /已连接/)
  }
  assert.deepEqual(nodes[0].outputs, [])
  assert.match(connectCanvasNodes(nodes, [], 'a', 'a', 'left', 'right').error, /自身/)
})

test('新拖线固定接入相反侧，快速进入右半边或经过右连接点都不会选错侧', () => {
  const { nearbyCanvasDropTarget } = logic('canvasConnections')
  const savedDocument = globalThis.document
  const ports = { left: { getBoundingClientRect: () => ({ left: 500, top: 200, width: 2, height: 2 }) }, right: { getBoundingClientRect: () => ({ left: 736, top: 200, width: 2, height: 2 }) } }
  const node = { dataset: { nodeId: 'target' }, querySelector: selector => ports[selector.includes('"left"') ? 'left' : 'right'] }
  const hit = { closest: () => node }
  try {
    globalThis.document = { elementFromPoint: () => hit }
    for (const x of [505, 620, 730, 752]) {
      const forward = nearbyCanvasDropTarget(x, 201, 'source', 'right')
      assert.equal(forward.side, 'left'); assert.equal(forward.port, ports.left)
      const reverse = nearbyCanvasDropTarget(x, 201, 'source', 'left')
      assert.equal(reverse.side, 'right'); assert.equal(reverse.port, ports.right)
    }
    assert.equal(nearbyCanvasDropTarget(730, 201, 'target', 'right'), null)
    globalThis.document = { elementFromPoint: () => null }
    assert.equal(nearbyCanvasDropTarget(400, 201, 'source', 'right'), null)
  } finally { if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument }
})

test('相反侧连接绑定上游输出与下游输入，图片和视频可引用上游当前图，旧同侧连接仍兼容', () => {
  const { connectCanvasNodes } = logic('canvasConnections')
  const { collectImageReferences } = logic('imageReferences')
  const { collectVideoReferences } = logic('videoModes')
  const { upstreamNodeIndex } = logic('nodePorts')
  const current = { assetId: 'selected', name: '当前参考.png', kind: 'img' }
  const source = { id: 'source', title: '上游参考', role: 'image', attachments: [current], imageCurrentId: 'current', imageHistory: [{ id: 'older', attachment: { ...current, assetId: 'older' } }, { id: 'current', attachment: current }] }
  for (const role of ['image', 'video']) for (const [fromSide, toSide] of [['right', 'left'], ['left', 'right'], ['right', 'right']]) {
    const target = { id: 'target', role, image: { references: [] } }, nodes = [source, target]
    const result = connectCanvasNodes(nodes, [], source.id, target.id, fromSide, toSide)
    const saved = JSON.parse(JSON.stringify(result))
    assert.deepEqual(upstreamNodeIndex(saved.edges).get('target'), ['source'])
    assert.equal(saved.edges[0].fromPort, 'output'); assert.equal(saved.edges[0].toPort, 'input')
    const refs = role === 'image' ? collectImageReferences(saved.nodes[1], saved.nodes, saved.edges) : collectVideoReferences('target', saved.nodes, saved.edges)
    assert.deepEqual(refs.map(ref => ref.assetId), ['selected'])
    assert.equal(refs[0].sourceNodeId, 'source')
  }
})

test('同侧混合接入和拖出，断开只影响此侧连线，保存快照保留侧边', () => {
  const { edgeTouchesSide } = logic('canvasConnections')
  const { portConnections, nodePortViews } = logic('nodePorts')
  const nodes = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }]
  const edges = JSON.parse(JSON.stringify([{ from: 'a', to: 'b', fromSide: 'left', toSide: 'right' }, { from: 'b', to: 'c', fromSide: 'right', toSide: 'left' }]))
  assert.equal(edges.filter(e => edgeTouchesSide(e, nodes[1], 'right')).length, 2)
  assert.equal(edges.filter(e => edgeTouchesSide(e, nodes[1], 'left')).length, 0)
  const connections = portConnections(new Map(nodes.map(n => [n.id, n])), edges)
  const view = nodePortViews(nodes[1], { width: 204, height: 160 }, connections.inputs.get('b'), connections.outputs.get('b'))
  assert.equal(view.canvasPorts[1].connections.length, 2)
})


test('H3 协议填写默认配置，编辑旧配置不会覆盖地址、模型或密钥', () => {
  const { H3_PROTOCOL, H3_WORKFLOW, H3_BASE, patchVideoModelForm, videoModelFormError } = logic('videoModels')
  const empty = { id: '', name: '', protocol: '', base: '', model: '', key: '' }
  const preset = patchVideoModelForm(empty, 'protocol', H3_PROTOCOL)
  assert.equal(preset.base, H3_BASE)
  assert.equal(preset.model, H3_WORKFLOW)
  assert.match(videoModelFormError(preset), /Token/)
  assert.equal(videoModelFormError({ ...preset, key: 'test-token' }), '')
  assert.match(videoModelFormError({ ...preset, model: 'other', key: 'test-token' }), /工作流/)
  const editing = { ...preset, id: 'existing', base: 'https://my.example.com', model: 'custom', key: 'my-key' }
  assert.deepEqual(patchVideoModelForm(editing, 'protocol', H3_PROTOCOL), editing)
  assert.equal(videoModelFormError({ ...preset, id: 'existing', key: '' }), '')
  assert.equal(empty.base, '')
})

test('H3 视频参数显示 768p 与时长范围，不悄悄替换旧参数，其他协议不受影响', () => {
  const { H3_PROTOCOL, videoNodeOptions } = logic('videoModels')
  const models = [{ ref: 'user:h3', protocol: H3_PROTOCOL }]
  const h3 = videoNodeOptions(models, 'user:h3', {})
  assert.deepEqual(h3.resolutionOptions.map((o) => o.value), ['480p', '768p'])
  assert.equal(h3.durationMax, 15)
  assert.equal(h3.durationMin, 1)
  assert.match(h3.hint, /不接收参考图片或音频/)
  const old = videoNodeOptions(models, 'user:h3', { resolution: '720p' })
  assert.deepEqual(old.resolutionOptions[2], { value: '720p', label: '720p（此模型不支持，请重选）', disabled: true })
  const mock = videoNodeOptions(models, 'mock', {})
  assert.deepEqual(mock.resolutionOptions.map((o) => o.value), ['480p', '720p', '1080p'])
  assert.equal(mock.durationMax, undefined)
})

test('视频模型配置界面提供 H3 协议入口、工作流说明及 Token 填写提示', () => {
  const { H3_PROTOCOL, H3_WORKFLOW, videoModelDialogOptions } = logic('videoModels')
  const ModelSettingsDialog = load(resolve(root, 'src/pages/storyboard-flow/components/ModelSettingsDialog.tsx')).default
  const form = { id: '', name: '', protocol: H3_PROTOCOL, base: '', model: H3_WORKFLOW, key: '' }
  const html = renderToString(React.createElement(ModelSettingsDialog, { flow: { modelDlgOpen: true, models: [], videoModels: [], videoProtocols: ['mock', H3_PROTOCOL], modelForm: form, videoModelForm: form, videoModelFormOpen: true, videoModelDialog: videoModelDialogOptions([], [], '') } }))
  assert.match(html, /AutoDL · MiniMax H3/)
  assert.match(html, /minimax_h3_lightx2v_no_pic/)
  assert.match(html, /ComfyUI/)
  assert.match(html, /不添加 Bearer/)
  assert.match(html, /全模态（多图参考）、首尾帧/)
})

test('画布连接点统一样式且不标记输入输出', () => {
  const NodePort = load(resolve(root, 'src/pages/storyboard-flow/components/NodePort.tsx')).default
  for (const direction of ['input', 'output']) for (const side of ['left', 'right']) {
    const html = renderToString(React.createElement(NodePort, { nodeId: 'n', direction, onStart: () => {}, port: { id: 'p', name: '命名连接点', side, offset: 60, connections: [] } }))
    assert.match(html, new RegExp(`data-port-side="${side}"`))
    assert.doesNotMatch(html, /data-port-direction=/)
    assert.match(html, /命名连接点/)
  }
})

test('视频运行预检拦截未配置、失效及未就绪模型，严格遵守单节点/下游范围', () => {
  const { videoRunIssue, H3_PROTOCOL } = logic('videoModels')
  const nodes = [{ id: 'in', role: 'input' }, { id: 'v', role: 'video', model: '' }]
  const edges = [{ from: 'in', to: 'v' }]
  assert.equal(videoRunIssue(nodes, edges, [], 'in', 'downstream').nodeId, 'v')
  assert.equal(videoRunIssue(nodes, edges, [], 'in', 'single'), null)
  assert.equal(videoRunIssue(nodes, edges, [], 'in', 'downstream').nodeId, 'v')
  assert.equal(videoRunIssue(nodes, edges, [], 'v', 'single').nodeId, 'v')
  nodes[1].model = 'user:h3'
  assert.match(videoRunIssue(nodes, edges, [], 'in', 'downstream').message, /不存在/)
  const models = [{ ref: 'user:h3', protocol: H3_PROTOCOL, ready: false, configError: '缺少 Token' }]
  assert.equal(videoRunIssue(nodes, edges, models, 'in', 'downstream').message, '当前模型暂不可用，请重新选择模型或联系本站客服。')
  models[0].ready = true
  assert.equal(videoRunIssue(nodes, edges, models, 'in', 'downstream'), null)
  nodes[1].model = 'mock'
  assert.match(videoRunIssue(nodes, edges, [{ ref: 'mock', ready: true }], 'in', 'downstream').message, /已移除/)
})

test('局部运行只将执行范围排队：无历史下游保持未运行，已有视频结果不丢失', () => {
  const { executionNodeIds, initialRunStates } = logic('runScope')
  const nodes = [{ id: 'in', role: 'input' }, { id: 'video', role: 'video' }, { id: 'other', role: 'work' }]
  const edges = [{ from: 'in', to: 'video' }]
  assert.deepEqual([...executionNodeIds(nodes, edges, 'in', 'single')], ['in'])
  assert.deepEqual([...executionNodeIds(nodes, edges, 'in', 'downstream')], ['in', 'video'])
  assert.equal(executionNodeIds(nodes, edges, '', 'downstream').size, 0)
  const first = initialRunStates(nodes, edges, {}, 'in', 'single')
  assert.equal(first.in.status, 'queued')
  assert.equal(first.video.status, 'idle')
  assert.equal(first.other.status, 'idle')
  const video = { status: 'done', output: '已有视频', outputAssetId: 'old-video', outputMime: 'video/mp4', tokens: 12, durationMs: 500 }
  const previous = { video, other: { status: 'failed', error: '历史失败', output: '' } }
  const rerun = initialRunStates(nodes, edges, previous, 'in', 'single')
  assert.deepEqual(rerun.video, video)
  assert.notEqual(rerun.video, video, '状态复制，不能污染历史')
  assert.deepEqual(rerun.other, previous.other)
  const downstream = initialRunStates(nodes, edges, previous, 'in', 'downstream')
  assert.equal(downstream.video.status, 'queued')
  assert.equal(downstream.video.output, '')
  assert.equal(downstream.video.outputAssetId, undefined)
  for (const status of ['idle', 'queued', 'running']) {
    assert.equal(initialRunStates(nodes, edges, { video: { ...video, status } }, 'in', 'single').video.status, 'idle')
  }
})

test('H3 基础 API 地址校验不能粘贴完整任务路径、查询参数或非 HTTPS 地址', () => {
  const { patchVideoModelForm, videoModelFormError, H3_PROTOCOL } = logic('videoModels')
  const form = patchVideoModelForm({ id: '', name: '', protocol: '', model: '', base: '', key: 'test-token' }, 'protocol', H3_PROTOCOL)
  for (const base of ['', 'http://autodl.art', 'https://user:pass@autodl.art', 'https://autodl.art/api/v1/comfyui/comfyui_workflow/id', 'https://autodl.art?key=secret']) {
    assert.ok(videoModelFormError({ ...form, base }))
  }
  assert.equal(videoModelFormError(form), '')
  assert.equal(videoModelFormError({ ...form, base: 'https://autodl.art/api/v1/' }), '')
})

test('主动添加自定义 H3 时展开带标签的表单，并提示保存绑定而非自动生成', () => {
  const { H3_PROTOCOL, H3_WORKFLOW, H3_BASE, videoModelDialogOptions } = logic('videoModels')
  const ModelSettingsDialog = load(resolve(root, 'src/pages/storyboard-flow/components/ModelSettingsDialog.tsx')).default
  const form = { id: '', name: 'H3', protocol: H3_PROTOCOL, base: H3_BASE, model: H3_WORKFLOW, key: '' }
  const flow = { modelDlgOpen: true, videoModelTargetId: 'v', videoModelSaving: false, models: [], videoModels: [], videoProtocols: ['mock', H3_PROTOCOL], modelForm: form, videoModelForm: form, videoModelFormOpen: true, videoModelDialog: videoModelDialogOptions([], [{ id: 'v', title: '视频', role: 'video' }], 'v') }
  const html = renderToString(React.createElement(ModelSettingsDialog, { flow }))
  assert.match(html, /基础 API 地址/)
  assert.match(html, /API Token/)
  assert.match(html, /保存并绑定视频块/)
  assert.match(html, /不会自动发起付费生成/)
  assert.doesNotMatch(html, /AI_PROVIDER_/)
  assert.doesNotMatch(html, /我的 Kimi/)
  const saving = renderToString(React.createElement(ModelSettingsDialog, { flow: { ...flow, videoModelSaving: true } }))
  assert.match(saving, /disabled=""[^>]*>保存中/)
})

test('系统视频模型优先展示，无需自定义 Token，保留已选模型且只绑定明确的视频块', () => {
  const { H3_PROTOCOL, H3_WORKFLOW, H3_BASE, videoModelDialogOptions, videoNodeOptions } = logic('videoModels')
  const platform = { ref: 'platform:AutoDL:' + H3_WORKFLOW, name: '系统 H3', protocol: H3_PROTOCOL, model: H3_WORKFLOW, base: H3_BASE, source: 'platform', ready: true }
  const user = { ...platform, ref: 'user:custom', name: '自定义 H3', source: 'user', id: 'custom' }
  const models = [{ ref: 'mock', name: '模拟', source: 'builtin', protocol: 'mock', ready: true }, user, platform]
  const nodes = [{ id: 'input', role: 'input', title: '输入' }, { id: 'v', role: 'video', title: '视频', model: user.ref }]
  const view = videoModelDialogOptions(models, nodes, 'v')
  assert.equal(view.hasSystemModel, true)
  assert.deepEqual(view.targets, [{ id: 'v', title: '视频' }])
  assert.equal(view.models[0].ref, platform.ref)
  assert.equal(view.models[0].useLabel, '使用系统模型')
  assert.equal(view.models[0].canUse, true)
  assert.equal(view.models[0].selected, false)
  assert.equal(view.models.find((model) => model.ref === user.ref).selected, true)
  assert.equal(nodes[1].model, user.ref, '打开选择器不能擅自覆盖自定义模型')
  assert.equal(models[0].ref, 'mock', '排序不改变原始模型列表')
  for (const target of ['', 'input', 'deleted']) {
    const unbound = videoModelDialogOptions(models, nodes, target)
    assert.equal(unbound.targetId, '')
    assert.ok(unbound.models.every((model) => !model.canUse))
  }
  const missingKey = videoModelDialogOptions([{ ...platform, ready: false, configError: '缺少 Token' }], nodes, 'v')
  assert.equal(missingKey.hasSystemModel, false)
  assert.equal(missingKey.models[0].canUse, false)
  assert.equal(missingKey.models[0].credentialNotice, '')
  assert.equal(videoModelDialogOptions([{ ...platform, ready: undefined }], nodes, 'v').hasSystemModel, false)
  assert.match(videoNodeOptions(models, '', {}).configurationNotice, /无需填写 Token/)
  assert.match(videoNodeOptions(models, platform.ref, {}).configurationNotice, /后端自动使用管理员配置/)
})

test('系统 H3 入口默认不显示 Token 输入框，通用模型管理也可指定视频块使用系统模型', () => {
  const { H3_PROTOCOL, H3_WORKFLOW, H3_BASE, videoModelDialogOptions } = logic('videoModels')
  const ModelSettingsDialog = load(resolve(root, 'src/pages/storyboard-flow/components/ModelSettingsDialog.tsx')).default
  const platform = { ref: 'platform:AutoDL:' + H3_WORKFLOW, name: '系统 H3', protocol: H3_PROTOCOL, model: H3_WORKFLOW, base: H3_BASE, source: 'platform', ready: true }
  const nodes = [{ id: 'v', title: '待绑定视频', role: 'video', model: '' }]
  const form = { id: '', name: '', protocol: '', base: '', model: '', key: '' }
  const flow = { modelDlgOpen: true, videoModelTargetId: 'v', videoModelSaving: false, models: [], videoModels: [platform], videoProtocols: ['mock', H3_PROTOCOL], modelForm: form, videoModelForm: form, videoModelFormOpen: false, videoModelDialog: videoModelDialogOptions([platform], nodes, 'v') }
  const html = renderToString(React.createElement(ModelSettingsDialog, { flow }))
  assert.match(html, /系统密钥已配置/)
  assert.match(html, /<button[^>]*>使用系统模型<\/button>/)
  assert.doesNotMatch(html, /type="password"/)
  assert.doesNotMatch(html, /保存并绑定视频块/)
  assert.match(html, /使用自己的 Token/)
  assert.match(html, /不会自动发起付费生成/)
  const general = renderToString(React.createElement(ModelSettingsDialog, { flow: { ...flow, videoModelTargetId: '' } }))
  assert.match(general, /应用到视频块/)
  assert.match(general, /待绑定视频/)
  assert.doesNotMatch(general, /API Token（AutoDL/)
  const busy = renderToString(React.createElement(ModelSettingsDialog, { flow: { ...flow, videoModelSaving: true } }))
  assert.match(busy, /disabled=""[^>]*>使用系统模型/)
  const unavailable = renderToString(React.createElement(ModelSettingsDialog, { flow: { ...flow, videoModelDialog: videoModelDialogOptions([{ ...platform, ready: false, configError: '缺少系统 Token' }], nodes, 'v') } }))
  assert.match(unavailable, /系统真实视频模型尚未就绪/)
  assert.match(unavailable, /disabled=""[^>]*>使用系统模型/)
  assert.doesNotMatch(unavailable, /系统密钥已配置/)
})

test('媒体卡片标出未配置和历史模拟 GIF，不把占位图误认为真实视频，仍无底部操作栏', () => {
  const { mediaNotice } = logic('nodeMedia')
  const { equalNodeCard } = logic('useNodeCard')
  const node = { role: 'video', model: '' }
  const run = { status: 'done', outputMime: 'image/gif' }
  assert.match(mediaNotice(node, run), /未配置视频模型/)
  assert.match(mediaNotice({ ...node, model: 'user:h3' }, run), /模拟动图/)
  assert.equal(mediaNotice({ ...node, model: 'user:h3' }, { ...run, outputMime: 'video/mp4' }), '')
  assert.equal(mediaNotice({ role: 'image' }, run), '')
  const view = buildNodeViews(fixture(1))[0]
  const before = { node: view, actions: {}, compact: false }
  assert.equal(equalNodeCard(before, { ...before, node: { ...view, mediaNotice: '模拟动图' } }), false)
  const Content = load(resolve(root, 'src/pages/storyboard-flow/components/MediaNodeContent.tsx')).default
  const html = renderToString(React.createElement(Content, { node: { ...view, role: 'video', mediaNotice: '未配置视频模型', mediaItems: [] }, onNaturalSize: () => {} }))
  assert.match(html, /未配置视频模型/)
  assert.doesNotMatch(html, /<button/)
})

test('连续编辑可逐步撤销重做，新编辑清除重做分支，并限制历史容量', () => {
  const { recordEdit, travelEdit, EDIT_HISTORY_LIMIT } = logic('editHistory')
  const initial = { nodes: [{ id: 'a', x: 0, input: '原文' }], edges: [], groups: [] }
  let history = { past: [], future: [] }, graph = initial
  for (let i = 1; i <= 105; i++) { const next = { ...graph, nodes: [{ ...graph.nodes[0], x: i }] }; history = recordEdit(history, { before: graph, after: next }); graph = next }
  assert.equal(history.past.length, EDIT_HISTORY_LIMIT)
  for (let i = 105; i > 5; i--) { const result = travelEdit(history, false); assert.equal(result.graph.nodes[0].x, i - 1); history = result.history }
  assert.equal(travelEdit(history, false), null)
  let result = travelEdit(history, true); assert.equal(result.graph.nodes[0].x, 6)
  const changed = { ...result.graph, nodes: [{ ...result.graph.nodes[0], input: '新分支' }] }
  history = recordEdit(result.history, { before: result.graph, after: changed })
  assert.equal(travelEdit(history, true), null)
  assert.equal(initial.nodes[0].input, '原文')
})

test('任务删除与连线、分组可原子撤销，整理同时恢复对应视角', () => {
  const { recordEdit, travelEdit } = logic('editHistory')
  const before = { nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }], groups: [{ id: 'g', name: '场景', nodeIds: ['a', 'b'] }] }
  const after = { nodes: [before.nodes[0]], edges: [], groups: [{ ...before.groups[0], nodeIds: ['a'] }] }
  const beforeView = { zoom: 1 }, afterView = { zoom: .5 }
  const history = recordEdit({ past: [], future: [] }, { before, after, beforeView, afterView })
  const undo = travelEdit(history, false); assert.equal(undo.graph, before); assert.equal(undo.viewport, beforeView)
  const redo = travelEdit(undo.history, true); assert.equal(redo.graph, after); assert.equal(redo.viewport, afterView)
})

test('分组按实际节点和接口尺寸包围，折叠索引仅改变展示且空组自动清理', () => {
  const { groupViews, collapsedGroupIndex, pruneGroups } = logic('workflowGroups')
  const nodes = [{ id: 'a', x: -50, y: 20, width: 204, height: 600 }, { id: 'b', x: 450, y: 70, width: 204, height: 160 }]
  const groups = [{ id: 'g', name: '场景一', nodeIds: ['a', 'b'], collapsed: false }]
  const expanded = groupViews(groups, nodes)[0]
  assert.ok(expanded.x < -50 && expanded.y < 20 && expanded.width > 704 && expanded.height > 600)
  const folded = groupViews([{ ...groups[0], collapsed: true }], nodes)
  assert.equal(folded[0].width, 240); assert.equal(folded[0].count, 2)
  assert.equal(collapsedGroupIndex(folded).get('a').id, 'g')
  assert.equal(groups[0].collapsed, false)
  assert.deepEqual(pruneGroups(groups, new Set(['b']))[0].nodeIds, ['b'])
  assert.deepEqual(pruneGroups(groups, new Set()), [])
  assert.equal(pruneGroups(groups, new Set(['a', 'b'])), groups)
})

const featureNode = (id, patch = {}) => ({ id, title: id, role: 'input', io: true, x: 0, y: 0, model: '', input: '正文', instr: '', instructions: '', reads: [], writes: [], ...patch })

test('运行前检查仅检查当前及下游，未连接图片不会阻止运行', () => {
  const { checkWorkflow } = logic('runPreflight')
  const { H3_MODES } = logic('videoModes')
  const nodes = [featureNode('up'), featureNode('image', { role: 'image' }), featureNode('video', { role: 'video', io: false, model: 'h3', video: { mode: 'frames', durationSec: 30 } })]
  const model = { ref: 'h3', protocol: 'autodl-minimax-h3', ready: true, modes: H3_MODES }
  const result = checkWorkflow(nodes, [{ from: 'up', to: 'video' }], {}, [], [model], { from: 'up', mode: 'downstream' })
  assert.equal(result.count, 2)
  assert.ok(!result.issues.some(issue => issue.nodeId === 'image'))
  assert.ok(result.issues.some(issue => issue.category === '参数'))
  assert.ok(result.issues.some(issue => issue.category === '参考图' && issue.nodeId === 'video'))
  assert.ok(!result.issues.some(issue => issue.category === '上游'))
})

test('局部运行检查只看执行范围，版本连线不扩展范围，边界上游需要完成', () => {
  const { checkWorkflow } = logic('runPreflight')
  const nodes = [featureNode('up'), featureNode('one'), featureNode('version', { role: 'video' })]
  const edges = [{ from: 'up', to: 'one' }, { from: 'one', to: 'version', kind: 'version' }]
  const intent = { from: 'one', mode: 'downstream' }
  assert.equal(checkWorkflow(nodes, edges, {}, [], [], intent).issues[0].category, '上游')
  const checked = checkWorkflow(nodes, edges, { up: { status: 'done', output: '', outputTruncated: true } }, [], [], intent)
  assert.equal(checked.count, 1); assert.deepEqual(checked.issues, [])
})

test('视频失败只预览历史不能运行下游，显式采用成功结果可复用且尊重截断标记', () => {
  const { checkWorkflow } = logic('runPreflight')
  const old = { status: 'done', output: '{{附件:旧输出待展开}}', outputAssetId: 'old', outputMime: 'video/mp4', outputTruncated: true }
  const video = featureNode('video', { role: 'video', resultHistory: [{ id: 'old', state: old }] })
  const downstream = featureNode('down', { role: 'output' })
  const edges = [{ from: 'video', to: 'down' }]
  const states = { video: { status: 'failed', output: '', error: '上游新请求失败' } }
  const intent = { from: 'down', mode: 'single' }
  assert.ok(checkWorkflow([video, downstream], edges, states, [], [], intent).issues.some(issue => issue.category === '上游'))
  const selected = { ...video, resultCurrentId: 'old' }
  assert.deepEqual(checkWorkflow([selected, downstream], edges, states, [], [], intent).issues, [])
  const complete = { ...selected, resultHistory: [{ id: 'old', state: { ...old, outputTruncated: false } }] }
  assert.ok(checkWorkflow([complete, downstream], edges, states, [], [], intent).issues.some(issue => issue.category === '引用'))
  assert.equal(states.video.status, 'failed')
})

test('运行检查定位缺失的图片和附件引用并拒绝循环图', () => {
  const { checkWorkflow } = logic('runPreflight')
  const nodes = [featureNode('one', { input: '{{参考图:missing}}{{图片:gone:参考.jpg}}{{附件:配音.wav}}' }), featureNode('two')]
  const intent = { from: 'one', mode: 'downstream' }
  assert.equal(checkWorkflow(nodes, [], {}, [], [], intent).issues.length, 3)
  assert.ok(checkWorkflow(nodes, [{ from: 'one', to: 'two' }, { from: 'two', to: 'one' }], {}, [], [], intent).issues.some(issue => issue.category === '连线'))
})

test('输入来源保留上游顺序、文件原名及独立视频修改，不把版本边当作输入', () => {
  const { inputSources } = logic('inputSources')
  const nodes = [featureNode('a', { attachments: [{ assetId: 'img', name: '场景 原图.jpg', kind: 'img' }] }), featureNode('b'), featureNode('v', { role: 'video', videoInputOverride: '当前修改' }), featureNode('old')]
  const edges = [{ from: 'b', to: 'v' }, { from: 'a', to: 'v' }, { from: 'a', to: 'v' }, { from: 'old', to: 'v', kind: 'version' }]
  const states = { a: { status: 'done', output: '甲段' }, b: { status: 'done', output: '乙段' }, old: { status: 'done', output: '旧版产物' } }
  const result = inputSources(nodes[2], nodes, edges, states, [])
  assert.deepEqual(result.texts.map(source => source.id), ['b', 'a'])
  assert.equal(result.automatic, '乙段\n\n甲段'); assert.equal(result.current, '当前修改'); assert.equal(result.canRestore, true)
  assert.equal(result.files[0].name, '场景 原图.jpg'); assert.equal(result.files[0].sourceId, 'a')
  assert.equal(states.a.output, '甲段')
})

test('提示词差异可还原两边全文，兼容空值、中文、emoji 与长文本', () => {
  const { textDifference } = logic('textDifference')
  for (const [before, after] of [['前文🐶奔跑后文', '前文🐱散步后文'], ['', '新增'], ['删除', ''], ['相同', '相同'], ['a'.repeat(100000) + '旧', 'a'.repeat(100000) + '新']]) {
    const diff = textDifference(before, after)
    assert.equal(diff.prefix + diff.removed + diff.suffix, before)
    assert.equal(diff.prefix + diff.added + diff.suffix, after)
    assert.equal(diff.changed, before !== after)
  }
})

test('采用视频只切换同系列标记，生成快照不受当前配置编辑影响', () => {
  const { videoFamilies, preferVideo, comparisonVersion, parameterComparison } = logic('videoComparison')
  const nodes = ['a', 'b', 'other'].map(id => featureNode(id, { role: 'video', input: '后来修改', videoPreferred: id !== 'b', video: { durationSec: 9 } }))
  const edges = [{ from: 'a', to: 'b', kind: 'version' }, { from: 'b', to: 'other' }]
  assert.equal(videoFamilies(nodes, edges).length, 2)
  const marked = preferVideo(nodes, edges, 'b')
  assert.equal(marked[0].videoPreferred, false); assert.equal(marked[1].videoPreferred, true); assert.equal(marked[2], nodes[2])
  const state = { a: { status: 'done', outputAssetId: 'clip', outputMime: 'video/mp4', videoSnapshot: { prompt: '生成时原文', model: 'h3', params: { durationSec: 5 }, references: ['原名.jpg'] } } }
  const view = comparisonVersion(nodes[0], nodes, edges, state)
  assert.equal(view.prompt, '生成时原文'); assert.equal(view.params.durationSec, 5); assert.equal(view.playable, true)
  const rows = parameterComparison(view, { ...view, params: { durationSec: 8 } })
  assert.equal(rows.find(row => row.label === '时长').changed, true)
  assert.equal(nodes[0].videoPreferred, true)
})

test('小地图包含负坐标任务和当前视野，空画布也有有效范围', () => {
  const { minimapBounds } = logic('useFlowNavigation')
  const view = { x: 1000, y: 0, width: 500, height: 400, zoom: 1 }
  const box = minimapBounds([{ x: -900, y: -100, width: 200, height: 300 }], view).split(' ').map(Number)
  assert.ok(box[0] < -900 && box[1] < -100 && box[0] + box[2] > 1500)
  assert.ok(minimapBounds([], view).split(' ').every(value => Number.isFinite(Number(value))))
})

test('所有任务类型的连接点菜单只断开当前侧连线，不暴露整个任务删除操作', () => {
  const Menu = load(resolve(root, 'src/pages/storyboard-flow/components/FlowContextMenu.tsx')).default
  for (const role of ['input', 'output', 'work', 'universal', 'image', 'video']) {
    for (const direction of ['input', 'output']) {
      const calls = []
      const tree = Menu({ menu: { kind: 'port', nodeId: 'target', nodeRole: role, title: '命名接口', port: { id: 'custom', direction, connectionCount: 2 } }, onDeletePort: () => calls.push('port'), onDelete: () => calls.push('node') })
      const buttons = elements(tree).filter((el) => el.props.role === 'menuitem')
      assert.deepEqual(buttons.map(elementText), ['断开此侧连线'])
      buttons[0].props.onClick()
      assert.deepEqual(calls, ['port'])
      assert.match(elementText(tree), /断开 2 条相关连线/)
      assert.doesNotMatch(elementText(tree), /删除任务|编辑视频|AI 润色/)
    }
  }
})

test('连接点右键与键盘操作固定节点、方向和接口 ID，阻止误删任务及误开始连线', () => {
  const { useNodePort } = logic('useNodePort')
  const menus = [], drags = []
  let input, output
  function Probe() {
    input = useNodePort('a', { id: 'shared', name: '参考', offset: 30, connections: [] }, 'input', (...args) => drags.push(args), (...args) => menus.push(args))
    output = useNodePort('a', { id: 'shared', name: '结果', offset: 60, connections: [] }, 'output', (...args) => drags.push(args), (...args) => menus.push(args))
    return null
  }
  renderToString(React.createElement(Probe))
  let prevented = 0, stopped = 0
  const event = { button: 2, preventDefault: () => prevented++, stopPropagation: () => stopped++ }
  input.onContextMenu(event); output.onContextMenu(event)
  assert.deepEqual(menus.map((args) => args.slice(1)), [['a', 'input', 'shared'], ['a', 'output', 'shared']])
  for (const key of ['Enter', ' ', 'ContextMenu', 'Delete', 'Backspace', 'F10']) input.onKeyDown({ ...event, key, shiftKey: key === 'F10' })
  assert.equal(menus.length, 8)
  assert.equal(prevented, 8)
  assert.equal(stopped, 8)
  input.onKeyDown({ ...event, key: 'z', ctrlKey: true })
  assert.equal(menus.length, 8, '保留画布撤销快捷键')
  output.onMouseDown(event)
  assert.deepEqual(drags, [])
})

test('图片替换、历史选择和撤销快照保留单张当前输出及独立参考草稿', () => {
  const { appendImage, adoptImage } = logic('imageTask')
  const old = { assetId: 'a', name: '第一张.png', kind: 'img' }, next = { assetId: 'b', name: '第二张.png', kind: 'img' }
  const empty = featureNode('image', { role: 'image', title: '图片', image: { references: [{ assetId: 'reference', kind: 'img' }] } })
  const first = { ...empty, ...appendImage(empty, old, 'upload', 'v1', '2026-09-16T00:00:00Z') }
  assert.equal(first.title, old.name)
  const second = { ...first, title: '自定义名称', ...appendImage({ ...first, title: '自定义名称' }, next, 'upload', 'v2', '2026-09-16T01:00:00Z') }
  assert.equal(second.title, '自定义名称')
  assert.deepEqual(second.attachments, [next])
  assert.equal(second.imageHistory.length, 2)
  const restored = { ...second, ...adoptImage(second, 'v1') }
  assert.deepEqual(restored.attachments, [old])
  assert.deepEqual(first.attachments, [old])
  assert.deepEqual(second.attachments, [next])
  assert.equal(restored.image.references[0].assetId, 'reference')
  const refs = logic('videoModes').collectVideoReferences('video', [restored, featureNode('video')], [{ from: 'image', to: 'video' }])
  assert.deepEqual(refs.map(ref => ref.assetId), ['a'])
  assert.equal(refs[0].nodeId, 'image')
})
test('图片旧名称引用卡和视频资产记号随当前图变化，运行检查允许直接消费上传图', () => {
  const { appendImage } = logic('imageTask')
  const original = featureNode('image', { role: 'image', title: '人物 孟文景', attachments: [{ assetId: 'old', name: '旧.png', kind: 'img' }] })
  const current = { ...original, ...appendImage(original, { assetId: 'new', name: '新.png', kind: 'img' }, 'upload', 'v2', '') }
  const work = featureNode('work', { role: 'work', model: 'mock', input: '{{图片:image:旧.png}}' })
  const edges = [{ from: 'image', to: 'work' }]
  const check = logic('runPreflight').checkWorkflow([current, work], edges, {}, [], [], { from: 'work', mode: 'single' })
  assert.deepEqual(check.issues, [])
  const refs = logic('videoModes').collectVideoReferences('work', [current, work], edges)
  const metas = logic('videoInputReferences').videoInputMetas(refs, [])
  const html = logic('refInput').refTextToHtml('{{图片:image:旧.png}} {{参考图:old}}', metas)
  assert.equal(refs[0].name, '新.png')
  assert.equal((html.match(/class="ref-name">人物 孟文景/g) ?? []).length, 2)
  assert.match(html, /data-token="\{\{图片:image:旧.png\}\}"/)
  assert.match(html, /data-token="\{\{参考图:old\}\}"/)
  assert.match(html, /\/asset\/new/)
  assert.doesNotMatch(html, /\/asset\/old/)
})
test('图片浮层区分当前输出、历史、生图参考和未配置模型状态', () => {
  const Panel = load(resolve(root, 'src/pages/storyboard-flow/components/ImageTaskPanel.tsx')).default
  const node = featureNode('image', { role: 'image', attachments: [{ assetId: 'current', name: '当前.png', kind: 'img' }], image: { references: [{ assetId: 'reference', name: '参考.png', kind: 'img' }] } })
  const flow = { wfId: 'test', imageEditorNode: node, nodes: [node], nodeViews: [], imageEdges: [], imageHistoryOpen: true }
  const html = renderToString(React.createElement(Panel, { flow }))
  assert.match(html, /图片历史/)
  assert.match(html, /aria-label="上传当前图片"/)
  assert.match(html, /aria-label="添加图片"/)
  assert.match(html, /生图模型/)
  assert.match(html, /aria-label="再次生成" disabled=""/)
  assert.doesNotMatch(html, /aria-modal="true"/)
})
test('新视频版本冻结图片块当前引用，后续切图不改变版本快照', () => {
  const image = featureNode('image', { role: 'image', attachments: [{ assetId: 'selected', name: '当前.png', kind: 'img' }], imageHistory: [{ id: 'old', attachment: { assetId: 'old', name: '旧.png', kind: 'img' } }, { id: 'new', attachment: { assetId: 'selected', name: '当前.png', kind: 'img' } }], imageCurrentId: 'new' })
  const video = featureNode('video', { role: 'video', videoInputOverride: '参考{{图片:image:旧.png}}和{{参考图:old}}', video: { mode: 'frames', firstFrameAssetId: 'old', lastFrameAssetId: 'selected' } })
  const result = logic('videoVersions').createVideoVersion([image, video], [{ from: 'image', to: 'video' }], 'video', 'version')
  assert.equal(result.node.input, '参考{{参考图:selected}}和{{参考图:selected}}')
  assert.equal(result.node.video.firstFrameAssetId, 'selected')
  assert.deepEqual(result.node.attachments.map(item => item.assetId), ['selected'])
  assert.equal(result.edges.at(-1).kind, 'version')
})

test('视频任务为空时默认绑定可用平台 H3 并补齐参数，保留已有明确值', () => {
  const { videoNodeDefaults, fillVideoDefaults } = logic('videoDefaults')
  const model = { ref: 'platform:h3', protocol: 'autodl-minimax-h3', source: 'platform', ready: true }
  const node = featureNode('video', { role: 'video', model: '' })
  assert.deepEqual(videoNodeDefaults(node, [model]), { model: model.ref, video: { mode: 'omni', durationSec: 5, aspectRatio: '16:9', resolution: '768p' } })
  const explicit = { mode: 'frames', durationSec: 12, aspectRatio: '9:16', resolution: '480p' }
  assert.deepEqual(fillVideoDefaults(explicit, model), explicit)
  assert.equal(videoNodeDefaults({ ...node, model: 'removed:h3' }, [model]).model, 'removed:h3')
  assert.equal(videoNodeDefaults(node, [{ ...model, ready: false }]).model, '')
  assert.equal(videoNodeDefaults(node, [{ ...model, protocol: 'mock' }]).model, '')
})
test('H3 模式切换给不兼容的参数补具体默认值，保留有效参数', () => {
  const { fillVideoDefaults } = logic('videoDefaults')
  const { changeVideoMode, H3_MODES } = logic('videoModes')
  const model = { ref: 'h3', protocol: 'autodl-minimax-h3' }
  const params = { mode: 'omni', durationSec: 5, aspectRatio: '16:9', resolution: '1080p', seed: 123 }
  const next = fillVideoDefaults(changeVideoMode(params, H3_MODES.find(item => item.id === 'frames')), model)
  assert.equal(next.resolution, '768p')
  assert.equal(next.durationSec, 5)
  assert.equal(next.seed, null)
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], role: 'video', model: 'h3', video: fillVideoDefaults({}, model) }
  const view = logic('useVideoEditor').videoEditorView(buildNodeViews(opts)[0], [{ ...model, ready: true }])
  assert.deepEqual(view.modeChoices.map(item => item.label), ['全能参考', '首尾帧'])
  assert.equal(view.resolutionChoices.some(item => item.value === ''), false)
})


test('Seedance 参数和上传上限来自驱动能力，首帧不要求尾帧', () => {
 const { videoNodeOptions, videoModelDisplayName } = logic('videoModels')
 const { videoParameterError, videoReferenceError, videoReferenceLimits, changeVideoMode } = logic('videoModes')
 const { fillVideoDefaults } = logic('videoDefaults')
 const first={id:'first',name:'首帧',workflow:'seedance-2.5',durationMin:4,durationMax:30,promptMax:200000,imageMin:1,imageMax:1,resolutions:['480p','720p'],aspectRatios:['adaptive'],seed:false}
 const model={ref:'managed:vp:seedance-2.5',name:'服务商 A · Seedance 2.5',model:'seedance-2.5',protocol:'seedance-video-tasks',source:'platform',ready:true,defaultMode:'text',modes:[first]}
 assert.equal(videoModelDisplayName(model),'Seedance 2.5')
 assert.equal(videoReferenceLimits(model).count,30)
 assert.equal(videoReferenceLimits({...model,model:'seedance-2.0-z'}).count,9)
 assert.ok(videoParameterError(model,{mode:'first',durationSec:3}))
 assert.equal(videoParameterError(model,{mode:'first',durationSec:30,aspectRatio:'adaptive'}),'')
 assert.ok(videoParameterError(model,{mode:'first',aspectRatio:'16:9'}))
 const params=fillVideoDefaults(changeVideoMode({durationSec:3,aspectRatio:'16:9',resolution:'768p',seed:123},first),model)
 assert.equal(params.durationSec,5);assert.equal(params.aspectRatio,'adaptive');assert.equal(params.resolution,'720p');assert.equal(params.seed,null)
 assert.equal(videoReferenceError(first,{firstFrameAssetId:'a'},[{assetId:'a'}]),'')
 assert.ok(videoReferenceError(first,{},[{assetId:'a'}]))
 const options=videoNodeOptions([model],model.ref,{mode:'first',durationSec:5})
 assert.equal(options.durationOptions.find(o=>o.value==='3').disabled,true)
 assert.equal(options.durationOptions.find(o=>o.value==='30').disabled,false)
})

test('画布上传多张同名图片各建独立块，并将当前图片传给连线视频', () => {
  const { canvasImageNodes } = logic('canvasImages')
  const { collectVideoReferences } = logic('videoModes')
  const { appendImage, adoptImage } = logic('imageTask')
  let id = 0
  const items = ['a', 'b', 'c', 'd'].map(assetId => ({ assetId, name: '参考图.png', kind: 'img', mime: 'image/png', size: 1024 }))
  const nodes = canvasImageNodes(items, { worldX: -120, worldY: 80 }, () => `upload-${++id}`, '2026-09-16T00:00:00Z')
  assert.equal(new Set(nodes.map(node => node.id)).size, 4)
  assert.equal(new Set(nodes.map(node => `${node.x},${node.y}`)).size, 4)
  assert.equal(nodes[3].x, -120)
  assert.ok(nodes[3].y > nodes[0].y)
  for (const [index, node] of nodes.entries()) {
    assert.equal(node.title, '参考图.png')
    assert.equal(node.role, 'image')
    assert.equal(node.attachments.length, 1)
    assert.equal(node.attachments[0].assetId, items[index].assetId)
    assert.equal(node.imageHistory[0].id, node.imageCurrentId)
  }
  const video = { id: 'video', role: 'video', attachments: [] }
  const edges = [{ from: nodes[0].id, to: 'video' }]
  assert.deepEqual(collectVideoReferences('video', [...nodes, video], edges).map(ref => ref.assetId), ['a'])
  const changed = { ...nodes[0], ...appendImage(nodes[0], items[1], 'upload', 'new-version', '') }
  assert.deepEqual(collectVideoReferences('video', [changed, video], edges).map(ref => ref.assetId), ['b'])
  const restored = { ...changed, ...adoptImage(changed, nodes[0].imageCurrentId) }
  assert.deepEqual(collectVideoReferences('video', [restored, video], edges).map(ref => ref.assetId), ['a'])
})

test('上传产生纯图像块，展示与右键均没有任务编辑入口', () => {
  const { canvasImageNodes } = logic('canvasImages')
  let next = 0
  const [node] = canvasImageNodes([{ assetId: 'ref', name: '参考.png', kind: 'img' }], { worldX: 0, worldY: 0 }, () => String(++next), '')
  assert.equal(node.imageDisplayOnly, true)
  const ImageContent = load(resolve(root, 'src/pages/storyboard-flow/components/ImageReferenceContent.tsx')).default
  const body = renderToString(React.createElement(ImageContent, { node: { ...node, mediaItems: [] }, onNaturalSize() {} }))
  assert.ok(body.includes('参考.png'))
  assert.ok(!body.includes('历史'))
  assert.ok(!body.includes('<input'))
  const ContextMenu = load(resolve(root, 'src/pages/storyboard-flow/components/FlowContextMenu.tsx')).default
  const menu = renderToString(React.createElement(ContextMenu, { menu: { kind: 'node', nodeRole: 'image', imageDisplayOnly: true, title: node.title }, templates: [], canViewMedia: true }))
  assert.ok(menu.includes('素材另存为'))
  assert.ok(menu.includes('复制副本'))
  assert.ok(menu.includes('删除素材'))
  assert.ok(!menu.includes('编辑图片'))
  assert.ok(!menu.includes('生成图片'))
})

test('混合媒体拖放按素材种类创建独立直通块并验证大小', () => {
  const { canvasImageNodes, canvasMediaError } = logic('canvasImages')
  const { nodeMediaItems } = logic('nodeMedia')
  let id = 0
  const nodes = canvasImageNodes(['img', 'video', 'audio'].map((kind, i) => ({ assetId: String(i), name: `${kind}.file`, kind })), { worldX: 10, worldY: 20 }, () => String(++id), '')
  assert.deepEqual(nodes.map(node => nodeMediaItems(node)[0].kind), ['image', 'video', 'audio'])
  for (const node of nodes.slice(1)) { assert.equal(node.io, true); assert.equal(node.mediaDisplayOnly, true); assert.equal(node.model, ''); assert.equal(node.attachments.length, 1) }
  assert.equal(canvasMediaError([{name: 'photo.png', size: 1}, {name: 'clip.MP4', size: 1024}, {name: 'music.mp3', size: 1024}]), '')
  assert.match(canvasMediaError([{name: 'music.wav', size: 16 * 1024 * 1024}]), /15MB/)
  assert.match(canvasMediaError([{name: 'clip.mp4', size: 201 * 1024 * 1024}]), /200MB/)
  assert.match(canvasMediaError([{name: 'bad.exe', size: 1}]), /不支持/)
  assert.match(canvasMediaError([{name: 'empty.mp3', size: 0}]), /不支持/)
  assert.match(canvasMediaError([{name: 'a.mp4', size: 150 * 1024 * 1024}, {name: 'b.mp4', size: 150 * 1024 * 1024}]), /250MB/)
})

test('素材行汇聚直接连线音视频，排除版本边、去重并支持类型筛选', () => {
  const { composerMedia, composerAttachments } = logic('composerMedia')
  const audio = { assetId:'a', kind:'audio', name:'声音.wav' }
  const nodes = [{ id:'target', attachments:[audio] }, { id:'sound', mediaDisplayOnly:true, attachments:[audio] }, { id:'clip', mediaDisplayOnly:true, title:'片段', attachments:[{assetId:'v',kind:'video',name:'视频.mp4'}] }, {id:'old',mediaDisplayOnly:true,attachments:[{assetId:'old',kind:'audio'}]}]
  const edges = [{from:'sound',to:'target'},{from:'clip',to:'target'},{from:'old',to:'target',kind:'version'}]
  const images = [{assetId:'i',kind:'img',name:'图.png'}]
  const media = composerMedia('target',nodes,edges,images,'all')
  assert.deepEqual(media.items.map(item=>item.assetId),['i','a','v'])
  assert.equal(media.extras[1].own,false)
  assert.deepEqual(composerMedia('target',nodes,edges,images,'video').items.map(item=>item.assetId),['v'])
  assert.equal(composerAttachments([audio],media.extras).length,2)
})


test('Seedance 展示使用模型名，不继承即梦服务商别名', () => {
 const { videoModelDisplayName } = logic('videoModels')
 const base = {ref:'managed:provider:model',name:'即梦 VIP',protocol:'seedance-video-tasks',source:'platform'}
 assert.equal(videoModelDisplayName({...base,model:'seedance-2.0-fast'}),'Seedance 2.0 Fast')
 assert.equal(videoModelDisplayName({...base,model:'seedance-2.0-z'}),'Seedance 2.0 · Z 线')
 assert.equal(videoModelDisplayName({...base,model:'doubao-seedance-2-0-260128'}),'Seedance 2.0')
})

test('媒体连线仅提供参考，不把文件名写进正文或锁定本块输入', () => {
 const { assembleAutomaticInput } = logic('nodeViews')
 const { hasTextUpstream } = logic('taskInput')
 const nodes = [{id:'img',role:'image',attachments:[{assetId:'a',kind:'img',name:'图.png'}]}, {id:'task',role:'video',input:'镜头缓缓推进'}, {id:'text',role:'work'}]
 const map = new Map(nodes.map(node=>[node.id,node]))
 assert.equal(assembleAutomaticInput(nodes[1],map,new Map([['task',['img']]]),{}),'镜头缓缓推进')
 assert.equal(assembleAutomaticInput({...nodes[1],input:''},map,new Map([['task',['img']]]),{}),'')
 assert.equal(hasTextUpstream('task',nodes,[{from:'img',to:'task'}]),false)
 assert.equal(assembleAutomaticInput(nodes[1],map,new Map([['task',['img','text']]]),{text:{output:'上游正文'}}),'上游正文')
})

test('图片任务自动引用连线当前图，去重并排除版本连线，断线不残留', () => {
  const { collectImageReferences } = logic('imageReferences')
  const target = featureNode('target', { role: 'image', input: '', image: { references: [{ assetId: 'own', kind: 'img', name: '自有.png' }] } })
  const source = featureNode('source', { role: 'image', attachments: [{ assetId: 'old', kind: 'img', name: '旧.png' }], imageCurrentId: 'new', imageHistory: [{ id: 'new', source: 'generated', attachment: { assetId: 'new', kind: 'img', name: '新.png' } }] })
  const edges = [{ from: 'source', to: 'target' }, { from: 'source', to: 'target' }]
  const refs = collectImageReferences(target, [target, source], edges)
  assert.deepEqual(refs.map(item => item.assetId), ['own', 'new'])
  assert.equal(refs[1].own, false)
  assert.equal(refs[1].source, source.title)
  assert.equal(target.input, '')
  assert.deepEqual(collectImageReferences(target, [target, source], [{ ...edges[0], kind: 'version' }]).map(item => item.assetId), ['own'])
  assert.deepEqual(collectImageReferences(target, [target, source], []).map(item => item.assetId), ['own'])
})

test('三版图片的画布、图片与视频连线始终使用当前版本而非陈旧附件', () => {
  const { nodeMediaItems } = logic('nodeMedia')
  const { collectImageReferences } = logic('imageReferences')
  const { collectVideoReferences } = logic('videoModes')
  const { adoptImage } = logic('imageTask')
  const versions = ['one', 'two', 'three'].map(id => ({ id, source: 'generated', attachment: { assetId: id, kind: 'img', name: id + '.png' } }))
  let source = featureNode('source', { role: 'image', imageHistory: versions, imageCurrentId: 'two', attachments: [versions[2].attachment] })
  const image = featureNode('image', { role: 'image' }), video = featureNode('video', { role: 'video' })
  const edges = [{ from: 'source', to: 'image' }, { from: 'source', to: 'video' }]
  for (const id of ['two', 'one', 'three']) {
    if (id !== 'two') source = { ...source, ...adoptImage(source, id) }
    assert.deepEqual(nodeMediaItems(source).map(item => item.assetId), [id])
    assert.deepEqual(collectImageReferences(image, [source, image, video], edges).map(item => item.assetId), [id])
    assert.deepEqual(collectVideoReferences(video.id, [source, image, video], edges).map(item => item.assetId), [id])
    const refs = collectVideoReferences(video.id, [source, image, video], edges)
    assert.deepEqual(refs[0].previousAssetIds, ['one', 'two', 'three'])
  }
  const legacy = { ...source, imageCurrentId: undefined, attachments: [versions[1].attachment] }
  assert.deepEqual(nodeMediaItems(legacy).map(item => item.assetId), ['two'])
  assert.deepEqual(collectImageReferences(image, [legacy, image], edges).map(item => item.assetId), ['two'])
  const invalid = { ...source, imageCurrentId: 'missing-version' }
  assert.deepEqual(nodeMediaItems(invalid), [])
  assert.deepEqual(collectImageReferences(image, [invalid, image], edges), [])
  assert.deepEqual(collectVideoReferences(video.id, [invalid, video], edges), [])
})

test('采用旧图片后迟到的生成查询不回滚，真正的新结果才更新当前图', () => {
  const { generatedImagePatch, currentImage } = logic('imageTask')
  const { resultAdoption } = logic('nodeResultSelection')
  const versions = ['one', 'two', 'three'].map(id => ({ id, source: 'generated', prompt: 'prompt-' + id, attachment: { assetId: id, kind: 'img', name: id + '.png' } }))
  const latest = featureNode('source', { role: 'image', imageHistory: versions, imageCurrentId: 'three', attachments: [versions[2].attachment] })
  const adopted = { ...latest, ...resultAdoption(latest, { id: 'two' }) }
  const before = structuredClone(adopted)
  assert.equal(generatedImagePatch(adopted, latest), undefined)
  assert.deepEqual(adopted, before)
  assert.equal(currentImage(adopted).attachment.assetId, 'two')
  const fourth = { id: 'four', source: 'generated', attachment: { assetId: 'four', kind: 'img', name: 'four.png' } }
  const refreshed = { ...adopted, ...generatedImagePatch(adopted, { imageHistory: [...versions, fourth], imageCurrentId: 'four' }) }
  assert.equal(currentImage(refreshed).attachment.assetId, 'four')
  assert.equal(refreshed.attachments[0].assetId, 'four')
  assert.equal(refreshed.imageHistory.length, 4)
  assert.equal(generatedImagePatch(refreshed, latest), undefined)
  const partial = { ...adopted, imageHistory: versions.slice(1) }
  const merged = { ...partial, ...generatedImagePatch(partial, latest) }
  assert.equal(merged.imageCurrentId, 'two', '补齐历史记录不得切换已有的当前图')
  assert.equal(merged.attachments[0].assetId, 'two')
  assert.equal(merged.imageHistory.length, 3)
})

test('图片引用沿用视频的资产与节点记号，旧数字引用转为文件名卡片', () => {
  const { collectImageReferences, imageReferencePrompt } = logic('imageReferences')
  const { videoInputMetas } = logic('videoInputReferences')
  const target = featureNode('target', { role: 'image', image: { references: [{ assetId: 'own', kind: 'img', name: '本图.png' }] } })
  const source = featureNode('source', { role: 'image', attachments: [{ assetId: 'linked', kind: 'img', name: '角色 原图.png' }] })
  const refs = collectImageReferences(target, [target, source], [{ from: 'source', to: 'target' }])
  const value = imageReferencePrompt('使用@图片1和@图片2', refs)
  assert.equal(value, '使用{{参考图:own}}和{{图片:source:角色 原图.png}}')
  const html = logic('refInput').refTextToHtml(value, videoInputMetas(refs, []))
  assert.match(html, /class="att-ref"/)
  assert.match(html, /contenteditable="false"/)
  assert.match(html, /角色 原图.png/)
  assert.match(html, /\/asset\/linked/)
})


test('生成结果按版本关联产物与提示词，复用输出不重复，独立执行相同输出仍计数',()=>{
 const {collectNodeResults}=logic('nodeResults')
 const state=(id,prompt)=>({status:'done',generationId:id,output:'same',inputSnapshot:{prompt,model:'text'}})
 const runs=[{id:'r2',startedAt:'2',states:{n:state('g2','第二次')}},{id:'r1',startedAt:'1',states:{n:state('g1','第一次')}}]
 const result=collectNodeResults([{id:'n',role:'work'}],[],runs,'r2',{n:state('g2','第二次')}).get('n')
 assert.equal(result.length,2);assert.deepEqual(result.map(r=>r.prompt),['第一次','第二次'])
 const image={id:'i',role:'image',imageHistory:[{id:'upload',source:'upload',attachment:{assetId:'u'}},{id:'generated',source:'generated',attachment:{assetId:'g'},prompt:'生成原文',params:{resolution:'2K'}}]}
 assert.equal(collectNodeResults([image],[],[],'',{}).get('i').length,1)
 assert.equal(collectNodeResults([image],[],[],'',{}).get('i')[0].prompt,'生成原文')
})

test('采用生成结果恢复快照，浏览历史不改写节点；图片和视频采用保持各自语义', () => {
  const { resultAdoption, selectedResultState } = logic('nodeResultSelection')
  const video = { id:'v', role:'video', input:'草稿', model:'current', video:{durationSec:5}, resultHistory:[{id:'older',state:{status:'done',outputAssetId:'old'}}] }
  const chosen = {id:'older',nodeId:'v',createdAt:'',output:'',prompt:'历史完整提示词',model:'old-model',params:{durationSec:10}}
  const patch = resultAdoption(video, chosen)
  assert.equal(video.model, 'current')
  assert.equal(patch.videoInputOverride, '历史完整提示词')
  assert.equal(patch.model, 'old-model')
  assert.deepEqual(patch.video,{durationSec:10})
  assert.equal(selectedResultState({...video,...patch},[video]).outputAssetId,'old')
  assert.equal(resultAdoption(video,{...chosen,prompt:undefined}).videoInputOverride,undefined)
  const image={role:'image',model:'new',image:{prompt:'new'},imageCurrentId:'two',imageHistory:[{id:'one',attachment:{assetId:'a',kind:'img'},source:'generated',prompt:'原提示词',model:'old',params:{resolution:'2K'},references:[{assetId:'ref'}]}]}
  const adopted=resultAdoption(image,{id:'one'})
  assert.equal(adopted.imageCurrentId,'one')
  assert.equal(adopted.attachments[0].assetId,'a')
  assert.equal(adopted.model,'old')
  assert.equal(adopted.image.prompt,'原提示词')
  assert.equal(adopted.image.references[0].assetId,'ref')
})

test('同节点视频重跑保留所有历史，失败不计结果，分页记录去重且参数独立', () => {
  const { collectNodeResults } = logic('nodeResults')
  const state = (id, seconds) => ({ status: 'done', generationId: id, output: id + '.mp4', outputAssetId: id, outputMime: 'video/mp4', videoSnapshot: { prompt: '提示词 ' + id, model: 'route-video:seedance', params: { durationSec: seconds }, references: [] } })
  const history = Array.from({ length: 13 }, (_, index) => ({ id: 'r' + index + ':video', runId: 'r' + index, createdAt: String(index + 1).padStart(2, '0'), state: state('r' + index + ':video', index + 1) }))
  const node = { id: 'video', role: 'video', resultHistory: history, videoInputOverride: '尚未生成的草稿', video: { durationSec: 30 } }
  const original = structuredClone(node)
  const runs = history.slice(-10).reverse().map(item => ({ id: item.runId, startedAt: item.createdAt, states: { video: item.state } }))
  const failed = { status: 'failed', generationId: 'failed:video', output: '', error: '上游失败' }
  const result = collectNodeResults([node], [], runs, 'failed', { video: failed }).get('video')
  assert.equal(result.length, 13)
  assert.deepEqual(result.map(item => item.id), history.map(item => item.id))
  assert.deepEqual(result.map(item => item.params.durationSec), Array.from({ length: 13 }, (_, index) => index + 1))
  assert.equal(result[0].prompt, '提示词 r0:video')
  assert.equal(result.at(-1).url, '/asset/r12:video')
  assert.deepEqual(node, original)
})

test('视频排队、运行及失败保留唯一成功预览，状态、错误及下游执行值不冒充成功', () => {
  const { videoPreviewState } = logic('nodeMedia')
  const old = { status: 'done', generationId: 'old', output: 'old.mp4', outputAssetId: 'old-video', outputMime: 'video/mp4' }
  for (const status of ['queued', 'running', 'failed']) {
    const opts = fixture(1)
    const node = { ...opts.nodes[0], role: 'video', model: 'route-video:seedance', resultHistory: [{ id: 'old', runId: 'r0', createdAt: '1', state: old }] }
    opts.nodes = [node]; opts.nodeById = new Map([[node.id, node]])
    const current = { status, output: '', error: status === 'failed' ? '生成失败已退款' : '', tokens: 0, durationMs: 0 }
    opts.runStates = { [node.id]: current }; opts.runStatus = status === 'failed' ? 'failed' : 'running'
    const view = buildNodeViews(opts)[0]
    assert.equal(view.statusCls, { queued: 'stQueued', running: 'stRunning', failed: 'stFailed' }[status])
    assert.equal(view.error, status === 'failed' ? '本次生成未完成，请检查任务设置或联系本站客服。' : '')
    assert.equal(view.mediaItems[0].assetId, 'old-video')
    assert.equal(videoPreviewState(node, current), old)
    assert.equal(node.resultCurrentId, undefined)
    assert.deepEqual(opts.runStates[node.id], current)
    const downstream = { id: 'down', role: 'output', input: '' }
    assert.equal(assembleAutomaticInput(downstream, new Map([[node.id, node], ['down', downstream]]), new Map([['down', [node.id]]]), opts.runStates), '')
  }
})

test('视频预览优先当前成功及显式采用，跳过失败记录，不以参考附件伪装生成结果', () => {
  const { videoPreviewState } = logic('nodeMedia')
  const old = { status: 'done', outputAssetId: 'old', outputMime: 'video/mp4' }
  const recent = { ...old, outputAssetId: 'recent' }
  const failed = { status: 'failed', outputAssetId: 'broken', outputMime: 'video/mp4' }
  const node = { id: 'video', role: 'video', resultHistory: [{ state: old }, { state: failed }], attachments: [{ assetId: 'reference', kind: 'video', mime: 'video/mp4' }] }
  assert.equal(videoPreviewState(node, recent), recent)
  assert.equal(videoPreviewState(node, recent, old), old)
  assert.equal(videoPreviewState(node, failed), old)
  assert.equal(videoPreviewState({ ...node, resultHistory: [] }, failed), undefined)
  const opts = fixture(1)
  opts.nodes[0] = { ...opts.nodes[0], ...node, id: 'n0', resultCurrentId: 'chosen', resultHistory: [{ id: 'chosen', state: old }] }
  opts.nodeById.set('n0', opts.nodes[0]); opts.runStates.n0 = { ...failed, error: '新请求失败' }; opts.runStatus = 'failed'
  const view = buildNodeViews(opts)[0]
  assert.equal(view.statusCls, 'stFailed')
  assert.equal(view.error, '本次生成未完成，请检查任务设置或联系本站客服。')
  assert.equal(view.mediaItems[0].assetId, 'old')
})

test('同视频单节点重跑不改变图，既有独立视频版本仍聚合且不作为执行依赖', () => {
  const { collectNodeResults } = logic('nodeResults')
  const { executionNodeIds, initialRunStates } = logic('runScope')
  const state = id => ({ status: 'done', output: id, generationId: id, outputAssetId: id, outputMime: 'video/mp4' })
  const nodes = ['up', 'video', 'down', 'legacy'].map(id => ({ id, role: ['video', 'legacy'].includes(id) ? 'video' : 'work' }))
  const edges = [{ from: 'up', to: 'video' }, { from: 'video', to: 'down' }, { from: 'video', to: 'legacy', kind: 'version' }]
  const original = structuredClone({ nodes, edges })
  const states = Object.fromEntries(nodes.map(n => [n.id, state(n.id)]))
  assert.deepEqual([...executionNodeIds(nodes, edges, 'video', 'single')], ['video'])
  const next = initialRunStates(nodes, edges, states, 'video', 'single')
  assert.equal(next.video.status, 'queued')
  for (const id of ['up', 'down', 'legacy']) assert.deepEqual(next[id], states[id])
  const results = collectNodeResults(nodes, edges, [{ id: 'old', startedAt: '1', states }], '', next)
  assert.deepEqual(results.get('video').map(item => item.nodeId).sort(), ['legacy', 'video'])
  assert.deepEqual({ nodes, edges }, original)
})

test('图片参考图严格限制单张小于50MB、去重汇总后合计小于80MB', () => {
 const {imageFileError,imageReferenceSizeError}=load(resolve(root,'src/pages/storyboard-flow/logic/imageTask.ts'))
 const mb=1024*1024
 assert.equal(imageFileError([{type:'image/png',size:49*mb}],false),'')
 assert.match(imageFileError([{type:'image/png',size:50*mb}],false),/50MB/)
 assert.equal(imageReferenceSizeError([{size:40*mb},{size:40*mb-1}]),'')
 assert.match(imageReferenceSizeError([{size:40*mb},{size:40*mb}]),/80MB/)
 const {collectImageReferences}=load(resolve(root,'src/pages/storyboard-flow/logic/imageReferences.ts'))
 const a={assetId:'a',kind:'img',name:'a.png',size:40*mb},b={assetId:'b',kind:'img',name:'b.png',size:40*mb}
 const target={id:'target',image:{references:[a]}}
 const source={id:'source',title:'source',attachments:[a,b]}
 const refs=collectImageReferences(target,[source,target],[{from:'source',to:'target'}])
 assert.equal(refs.length,2)
 assert.match(imageReferenceSizeError(refs),/80MB/)
})


test('输入框运行只沿已有数据连线执行，单跑不附带旧自动结果块', () => {
  const { executionNodeIds, initialRunStates } = logic('runScope')
  const nodes = [{ id: 'current', role: 'work' }, { id: 'other', role: 'work' }, { id: 'sink', role: 'output', autoOutputFor: 'current' }, { id: 'version', role: 'work' }]
  assert.deepEqual([...executionNodeIds(nodes, [], 'current', 'downstream')], ['current'])
  const edges = [{ from: 'current', to: 'other' }, { from: 'other', to: 'sink' }, { from: 'current', to: 'version', kind: 'version' }]
  assert.deepEqual([...executionNodeIds(nodes, edges, 'current', 'downstream')], ['current', 'other', 'sink'])
  assert.deepEqual([...executionNodeIds(nodes, edges, 'current', 'single')], ['current'])
  assert.equal(initialRunStates(nodes, [], {}, 'current', 'downstream').other.status, 'idle')
})

test('空工作流接口的 null 集合规范为空数组，保留已有节点内容', () => {
  const { normalizeWorkflowDetail } = load(resolve(root, 'src/utils/workflowDetail.ts'))
  const raw = { workflow: { id: 'empty', name: '空画布', nodes: null, edges: null, groups: null }, memory: null, lastRun: { id: 'r', states: null, logs: null, memory: null } }
  const detail = normalizeWorkflowDetail(raw)
  assert.deepEqual(detail.workflow.nodes, [])
  assert.deepEqual(detail.workflow.edges, [])
  assert.deepEqual(detail.lastRun.states, {})
  assert.deepEqual(detail.lastRun.logs, [])
  assert.equal(raw.workflow.nodes, null)
  const nodes = [{ id: 'one', input: '保留正文', inputs: null }]
  assert.equal(normalizeWorkflowDetail({ workflow: { nodes, edges: [] }, memory: [] }).workflow.nodes, nodes)
})

test('运行前检查区分图片待生成、生成中和失败，不误报缺少参考图', () => {
  const { checkWorkflow } = logic('runPreflight')
  const image = featureNode('image', { role: 'image', io: false, image: { prompt: '场景', aspectRatio: '16:9' } })
  const intent = { from: 'image', mode: 'downstream' }
  const check = node => checkWorkflow([node], [], {}, [], [], intent).issues
  assert.equal(check(image)[0].category, '待生成')
  assert.match(check(image)[0].message, /不会启动生图/)
  assert.equal(check({ ...image, imageGeneration: { id: 'g', status: 'running' } })[0].category, '生成中')
  assert.match(check({ ...image, imageGeneration: { id: 'g', status: 'failed', error: '可用余额不足，请充值或等待当前任务结算；待核对消费请联系管理员处理' } })[0].message, /余额不足/)
  assert.equal(check({ ...image, imageGeneration: { id: 'g', status: 'failed', error: '喵呜 HTTP 403：insufficient user quota' } })[0].message, '本站生成服务暂不可用，请稍后重试或联系客服。')
  assert.deepEqual(check({ ...image, attachments: [{ kind: 'img', assetId: 'a', name: '场景.png' }] }), [])
})

test('输入格式化一句一行，保留小数、画幅、引用及代码，不重复插入换行', () => {
  const { formatTaskInput } = logic('formatTaskInput')
  const text = '16:9横幅，高度1.55米。山门外景；无角色！“保持自然光。”根据{{任务:id:山门。说明}}绘制。'
  const expected = '16:9横幅，高度1.55米。\n山门外景；\n无角色！\n“保持自然光。”\n根据{{任务:id:山门。说明}}绘制。'
  assert.equal(formatTaskInput(text), expected)
  assert.equal(formatTaskInput(expected), expected)
  assert.equal(formatTaskInput('First sentence. Next one? Last!'), 'First sentence.\nNext one?\nLast!')
  assert.equal(formatTaskInput('参考https://example.com/a.png?x=1.55。继续。'), '参考https://example.com/a.png?x=1.55。\n继续。')
  assert.equal(formatTaskInput('```json\n{"text":"第一句。第二句。"}\n```'), '```json\n{"text":"第一句。第二句。"}\n```')
})

test('JSON格式化对齐结构并保持字符串、长整数和重复键原样', () => {
  const { formatTaskInput } = logic('formatTaskInput')
  const json = '[{"name":"人物提取结果","id":9007199254740993,"description":"第一句。第二句；不能拆开字符串","nested":{"a":[],"a":{}}}]'
  const formatted = formatTaskInput(json)
  assert.match(formatted, /\n  \{\n    "name": "人物提取结果",/)
  assert.ok(formatted.includes('9007199254740993'))
  assert.ok(formatted.includes('"description": "第一句。第二句；不能拆开字符串"'))
  assert.equal((formatted.match(/"a":/g) || []).length, 2)
  assert.equal(formatTaskInput(formatted), formatted)
  assert.deepEqual(JSON.parse(formatted), JSON.parse(json))
  assert.equal(formatTaskInput('{"invalid":"第一句。'), '{"invalid":"第一句。')
})

test('直接编辑结果保留身份并同步结果块，保存差异不会包含普通历史或截断正文', () => {
 const {editResultText,resultTextEdits,currentResultStates}=logic('resultTextEditing')
 const original=[{id:'a',resultHistory:[{id:'g',state:{status:'done',generationId:'g',output:'原文'}}]},{id:'b',autoOutputFor:'a'}]
 const edited=editResultText(original,'a','修改')
 assert.equal(edited[0].resultCurrentId,'g')
 assert.equal(currentResultStates(edited,{})['b'].output,'修改')
 assert.equal(original[0].resultHistory[0].state.output,'原文')
 assert.deepEqual(resultTextEdits(edited,original),[{nodeId:'a',resultId:'g',before:'原文',output:'修改'}])
 assert.deepEqual(resultTextEdits(edited,edited),[])
 const again=editResultText(edited,'a','第二次')
 assert.equal(resultTextEdits(again,edited)[0].before,'修改')
 const partial=[{id:'a',resultHistory:[{id:'g',state:{status:'done',output:'截断',outputTruncated:true}}]}]
 assert.equal(editResultText(partial,'a','覆盖'),partial)
})


test('canvas previews preserve canonical original media and reference assets', () => {
  const { mediaDisplaySource } = logic('canvasMedia')
  const media = { assetId: 'original-v3', name: '4K.png', url: '/asset/original-v3', kind: 'image', source: 'output' }
  const before = structuredClone(media)
  assert.equal(mediaDisplaySource(media, true), '/asset/original-v3/preview?size=512')
  assert.equal(mediaDisplaySource(media, false), media.url)
  for (const kind of ['video', 'audio']) assert.equal(mediaDisplaySource({ ...media, kind }, true), media.url)
  assert.deepEqual(media, before)
})

test('only canvas cards opt into previews; full media viewers load original files', () => {
  const MediaPreview = load(resolve(root, 'src/pages/storyboard-flow/components/MediaPreview.tsx')).default
  const media = { assetId: 'original-v3', name: '4K.png', url: '/asset/original-v3', kind: 'image', source: 'output' }
  const card = renderToString(React.createElement(MediaPreview, { media, canvasPreview: true }))
  const viewer = renderToString(React.createElement(MediaPreview, { media, controls: true }))
  const video = renderToString(React.createElement(MediaPreview, { media: { ...media, kind: 'video' }, controls: true }))
  assert.match(card, /src="\/asset\/original-v3\/preview\?size=512"/)
  assert.match(viewer, /src="\/asset\/original-v3"/)
  assert.match(video, /<video[^>]*src="\/asset\/original-v3"/)
  assert.doesNotMatch(viewer + video, /preview\?size=/)
})


test('指定任务预检保留定位与运行入口', () => {
  const Dialog = load(resolve(root, 'src/pages/storyboard-flow/components/RunCheckDialog.tsx')).default
  const props = { onClose() {}, onRefresh() {}, onRun() {}, onLocate() {}, running: false }
  const check = { intent: { from: 'a', mode: 'single' }, issues: [], count: 1, videoCount: 0 }
  const html = renderToString(React.createElement(Dialog, { ...props, check }))
  assert.match(html, /运行 1 个任务/)
  assert.match(html, /仅当前任务/)
  assert.doesNotMatch(html, /整个工作流/)
})


test('视频阶段进度依据活动运行，保存前不显示完成，停止和失败不继续生成', () => {
  const { videoGenerationProgress: progress } = logic('videoGenerationProgress')
  const state = { status: 'running', videoProgress: { kind: 'stage', phase: 'saving', progress: 90 } }
  assert.deepEqual(progress(state, 'running'), { value: 90, label: '正在保存视频' })
  assert.equal(progress({ ...state, status: 'failed' }, 'running'), undefined)
  assert.equal(progress({ ...state, status: 'queued' }, 'stopped'), undefined)
  assert.deepEqual(progress({ ...state, status: 'done', outputAssetId: 'asset' }, 'done'), { value: 100, label: '视频已完成' })
  assert.equal(progress({ ...state, status: 'done' }, 'done'), undefined)
  assert.equal(progress({ ...state, videoProgress: { ...state.videoProgress, progress: 100 } }, 'running').value, 99)
  assert.equal(progress({ status: 'running', usage: { taskId: 'task', status: 'running' } }, 'running').value, 35)
  assert.equal(progress({ status: 'running', usage: { taskId: 'task', status: 'succeeded' } }, 'running').value, 80)
})

test('个人账号视频显示网页实际百分比，100% 等待回传且未知阶段不伪造数字', () => {
  const { videoGenerationProgress: progress } = logic('videoGenerationProgress')
  const { taskCardStatus } = logic('taskCardFeedback')
  const Notice = load(resolve(root, 'src/pages/storyboard-flow/components/TaskCardNotice.tsx')).default
  const node = { role: 'video', mediaItems: [], statusCls: 'stRunning' }
  const state = { status: 'running', videoProgress: { kind: 'browser', phase: 'generating', progress: 0 } }
  for (const value of [0, 37, 47.5, 100]) {
    state.videoProgress.progress = value
    const view = progress(state, 'running')
    const status = taskCardStatus({ ...node, videoProgress: view.value, videoProgressLabel: view.label, videoProgressKind: view.kind })
    assert.equal(status.progress, value)
    assert.notEqual(status.tone, 'done')
    const html = renderToString(React.createElement(Notice, status))
    assert.ok(html.replace(/<!--.*?-->/g, '').includes(`${value}%`)); assert.match(html, /生成进度/)
    assert.doesNotMatch(html, /阶段进度|已完成/)
  }
  for (const phase of ['generating', 'downloading', 'saving', 'accepted']) {
    const view = progress({ ...state, videoProgress: { phase, kind: 'indeterminate', progress: 0 } }, 'running')
    const status = taskCardStatus({ ...node, videoProgress: view.value, videoProgressLabel: view.label, videoProgressKind: view.kind })
    const html = renderToString(React.createElement(Notice, status))
    assert.equal(status.progress, undefined); assert.match(html, /<progress/)
    assert.doesNotMatch(html, /\d+%|value="|已完成/)
  }
  assert.equal(progress({ ...state, status: 'failed' }, 'running'), undefined)
  assert.equal(progress(state, 'stopped'), undefined)
  const done = progress({ ...state, status: 'done', outputAssetId: 'saved-video' }, 'done')
  assert.equal(taskCardStatus({ ...node, videoProgress: done.value, videoProgressLabel: done.label, videoProgressKind: done.kind, statusCls: 'stDone' }).tone, 'done')
})

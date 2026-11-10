import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src/pages/storyboard-flow/logic')
const require = createRequire(import.meta.url), cache = new Map()
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = name => {
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts'].find(existsSync))
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}

const { prepareReferenceMatch, applyReferenceMatch, previewReferenceReplacement } = load(resolve(root, 'referenceMatch.ts'))
const { explicitReferenceFilenames, findReferenceFilenames } = load(resolve(root, 'referenceMatchText.ts'))
const image = (assetId, name = assetId + '.png') => ({ assetId, name, kind: 'img', mime: 'image/png' })
const node = (id, role, extra = {}) => ({ id, role, title: id, icon: 'image', io: false, x: 0, y: 0, model: '', instructions: '隐藏指令', instr: '', input: '', reads: [], writes: [], ...extra })
const source = (id, title) => node(id, 'image', { title, attachments: [image(id)] })
const graph = (nodes, edges = []) => ({ nodes, edges, groups: [] })
const get = (g, id) => g.nodes.find(n => n.id === id)
const storyboard = readFileSync(resolve(root, '../../../../scripts/fixtures/reference-storyboard.txt'), 'utf8')

test('文件名后紧接中文说明：完整匹配并仅替换文件名，保留视角和动作', () => {
  const filename = '林间空地全景四视图.png'
  const input = `镜头1（0-3.6秒）\n视角依据：${filename}左下侧视图的枝干、近侧岩石；机位：树间枝桠外侧略高于人肩。\n音效：树皮抓擦、枝叶摇晃。`
  const g = graph([source('scene', filename), node('t', 'video', { input })])
  const plan = prepareReferenceMatch(g, 't', input), preview = previewReferenceReplacement(plan)
  assert.equal(plan.rows[0].selected, 'node:scene')
  assert.equal(preview.fileCount, 1); assert.equal(preview.nameCount, 0)
  assert.equal(explicitReferenceFilenames(input)[0].text, filename)
  assert.equal(preview.text, input.replace(filename, '{{图片:scene:林间空地全景四视图.png}}'))
  assert.equal(get(applyReferenceMatch(g, plan), 't').input.split('\n').slice(1).join('\n'), preview.text)
  assert.equal(get(g, 't').input, input)
})

test('连写的模糊文件名与介绍区共用提取和替换规则，仍需人工选图', () => {
  for (const input of ['视角依据：林间空地全景四视图.png左下侧视图。', '【场景设定】\n参考图：林间空地全景四视图.png左下侧视图。\n【分镜脚本】\n林间空地全景四视图.png的岩石。']) {
    const g = graph([source('scene', '场景 林间空地 全景四视图'), node('t', 'video', { input })])
    const plan = prepareReferenceMatch(g, 't', input), row = plan.rows[0]
    assert.equal(row.fuzzy, true); assert.equal(row.selected, '')
    assert.equal(previewReferenceReplacement(plan).count, 0)
    assert.throws(() => applyReferenceMatch(g, plan), /选择一张/)
    row.selected = 'node:scene'
    assert.equal(previewReferenceReplacement(plan).text, input.replaceAll('林间空地全景四视图.png', '{{图片:scene:场景 林间空地 全景四视图}}'))
  }
})

test('支持多种扩展名后接中文，不截断长文件名、备份后缀、英文续写或路径', () => {
  const valid = ['林壮.png的侧面', '林壮.JPG左侧', '林壮.jpeg右侧', '林壮.webp正面', '林壮.gif上方', '林壮.avif下方', '林壮.png[左侧]', '林壮.png（左侧）', '林壮.png左侧3.6秒']
  const invalid = ['小林壮.png的侧面', '林壮.png.bak', '林壮.pngBack', '林壮.png2', 'folder/林壮.png左侧', 'https://example.com/林壮.png的侧面', '{{图片:old:林壮.png}}']
  const prompt = [...valid, ...invalid, '林壮.png备份.jpg右侧'].join('\n')
  const hits = findReferenceFilenames(prompt, [{ key: 'short', names: ['林壮'] }, { key: 'long', names: ['林壮.png备份'] }])
  assert.equal(hits.length, valid.length + 1)
  assert.deepEqual(hits.at(-1).keys, ['long'])
  assert.equal(explicitReferenceFilenames('林壮.png备份.jpg右侧')[0].text, '林壮.png备份.jpg')
  assert.equal(explicitReferenceFilenames('林壮.png.bak').length, 0)
})

test('角色介绍按用户示例保留原名并插入真实引用，四足大地吼人工选择大地吼，旁白不插图', () => {
  const input = '【角色介绍】\n林壮（A级）：0秒；伏在巨兽头部眼侧，左手扣鳞缝，右手倒握骨尖长矛发动致命刺击。\n四足大地吼（G级）：0秒；成年四足鳞甲巨兽，眼部成为攻击目标；遭受眼部重创。\n旁白（仅声音）：0.8秒；解释探索队矛尖已由石制换成骨制及其优缺点。'
  const g = graph([source('actor', '人物 林壮'), source('beast', '大地吼'), source('narrator', '旁白'), node('t', 'video', { input })])
  const original = structuredClone(g), plan = prepareReferenceMatch(g, 't', input)
  const actor = plan.rows.find(row => row.originalName === '林壮'), beast = plan.rows.find(row => row.originalName === '四足大地吼')
  assert.equal(actor.selected, 'node:actor'); assert.equal(beast.fuzzy, true); assert.equal(beast.selected, '')
  assert.equal(plan.rows.find(row => row.name === '旁白').enabled, false)
  assert.throws(() => applyReferenceMatch(g, plan), /选择一张/)
  beast.selected = 'node:beast'
  const preview = previewReferenceReplacement(plan)
  assert.equal(preview.fileCount, 0); assert.equal(preview.nameCount, 2)
  const expected = input.replace('林壮（', '林壮{{图片:actor:人物 林壮}}（').replace('四足大地吼（', '四足大地吼{{图片:beast:大地吼}}（')
  assert.equal(preview.text, expected)
  const next = applyReferenceMatch(g, plan)
  assert.deepEqual(g, original)
  assert.equal(get(next, 't').input.split('\n').slice(1).join('\n'), expected)
  assert.deepEqual(next.edges.map(edge => edge.from), ['actor', 'beast'])
  const persisted = JSON.parse(JSON.stringify(next)), repeated = prepareReferenceMatch(persisted, 't', get(persisted, 't').input)
  assert.equal(previewReferenceReplacement(repeated).count, 0)
  assert.deepEqual(applyReferenceMatch(persisted, repeated), persisted)
})

test('无扩展名插入只定位介绍名称，保留评级、空格、换行和分镜正文，重复条目逐处插入', () => {
  const input = '【角色介绍】\r\n  1. 林壮 (A级)：0秒；林壮握矛。\r\n林壮（B级）：另一个镜头。\r\n【道具介绍】\r\n- 骨矛：保留原样。\r\n【分镜脚本】\r\n林壮举起骨矛，林壮.png左下侧视图为依据。'
  const g = graph([source('actor', '人物 林壮'), source('spear', '道具 骨矛'), node('t', 'video', { input })])
  const plan = prepareReferenceMatch(g, 't', input), preview = previewReferenceReplacement(plan)
  assert.equal(preview.nameCount, 3); assert.equal(preview.fileCount, 1)
  assert.equal(preview.text, input.replace('林壮 (', '林壮{{图片:actor:人物 林壮}} (').replace('林壮（', '林壮{{图片:actor:人物 林壮}}（').replace('骨矛：', '骨矛{{图片:spear:道具 骨矛}}：').replace('林壮.png', '{{图片:actor:人物 林壮}}'))
  const next = applyReferenceMatch(g, plan)
  assert.deepEqual(applyReferenceMatch(next, prepareReferenceMatch(next, 't', get(next, 't').input)), next)
})

test('同名裸名需要核对且取消不插入，附件使用资产引用，普通叙述不添加标签', () => {
  const input = '【角色介绍】\n林壮：0秒；向前移动。\n【分镜脚本】\n林壮走来。'
  const g = graph([source('a', '林壮'), source('b', '林壮'), node('t', 'video', { input })])
  const plan = prepareReferenceMatch(g, 't', input), row = plan.rows[0]
  assert.equal(row.selected, ''); assert.equal(previewReferenceReplacement(plan).count, 0)
  row.selected = 'node:b'; row.enabled = false
  assert.equal(previewReferenceReplacement(plan).text, input)
  row.enabled = true
  assert.equal(previewReferenceReplacement(plan).text, input.replace('林壮：', '林壮{{图片:b:林壮}}：'))
  const own = graph([node('t', 'video', { input, attachments: [image('owned', '林壮.png')] })])
  assert.equal(previewReferenceReplacement(prepareReferenceMatch(own, 't', input)).text, input.replace('林壮：', '林壮{{参考图:owned}}：'))
  assert.equal(previewReferenceReplacement(prepareReferenceMatch(g, 't', '林壮走来。')).count, 0)
})

test('仅声音、画外音和旁白均跳过，人物正文提到旁白不影响其介绍引用', () => {
  const input = '【角色介绍】\n老者（仅声音）：0秒。\n解说：说明情况。\n林强（画外音）：1秒。\n林壮：听到旁白的声音。\n【分镜脚本】\n林强出声。'
  const g = graph(['老者', '解说', '林强', '林壮'].map((name, i) => source('p' + i, '人物 ' + name)).concat(node('t', 'video')))
  const plan = prepareReferenceMatch(g, 't', input)
  assert.deepEqual(plan.rows.filter(row => row.enabled).map(row => row.selected), ['node:p3'])
  assert.equal(previewReferenceReplacement(plan).text, input.replace('林壮：', '林壮{{图片:p3:人物 林壮}}：'))
})

test('裸名引用格式化后仍幂等，原稳定引用失效时不重新猜选相似图片', () => {
  const { formatTaskInput } = load(resolve(root, 'formatTaskInput.ts'))
  const g = graph([source('a', '人物 林壮'), source('b', '人物 林壮 新造型'), node('t', 'video')])
  const input = '【角色介绍】\n林壮（A级）：0秒；左手扶树。\n【分镜脚本】\n林壮向前。'
  const next = applyReferenceMatch(g, prepareReferenceMatch(g, 't', input)), formatted = formatTaskInput(get(next, 't').input)
  const plan = prepareReferenceMatch(next, 't', formatted)
  assert.equal(previewReferenceReplacement(plan).count, 0)
  assert.equal(get(applyReferenceMatch(next, plan), 't').input, formatted)
  const missing = { ...next, nodes: next.nodes.filter(node => node.id !== 'a') }
  assert.equal(prepareReferenceMatch(missing, 't', formatted).rows.filter(row => row.enabled).length, 0)
})

test('场景名称也保留原名插引用，明确跨行文件名仍优先且不重复加在人物名后', () => {
  const input = '【场景设定】\n场景名称：林间空地；树木环绕。\n【角色介绍】\n林壮（A级）：0秒；\n独立造型参考：林壮夜间.png左侧视角。'
  const g = graph([source('scene', '场景 林间空地'), source('actor', '人物 林壮'), source('night', '人物 林壮夜间'), node('t', 'video')])
  const plan = prepareReferenceMatch(g, 't', input), preview = previewReferenceReplacement(plan)
  assert.equal(preview.nameCount, 1); assert.equal(preview.fileCount, 1)
  assert.equal(preview.text, input.replace('林间空地；', '林间空地{{图片:scene:场景 林间空地}}；').replace('林壮夜间.png', '{{图片:night:人物 林壮夜间}}'))
  const next = applyReferenceMatch(g, plan)
  assert.deepEqual(applyReferenceMatch(next, prepareReferenceMatch(next, 't', get(next, 't').input)), next)
})

test('模糊匹配空格与分隔符差异，必须手动选图和最终确认才替换原文件名', () => {
  const input = '【角色介绍】\n林昭：造型参考：林昭-古装.png。\n【分镜脚本】\n林昭-古装.png 从门口走来，林昭保持沉默。'
  const g = graph([source('actor', '人物 林昭 古装'), source('wrong', '场景 林昭-古装'), node('t', 'video', { input })])
  const before = structuredClone(g), plan = prepareReferenceMatch(g, 't', input), row = plan.rows[0]
  assert.equal(row.fuzzy, true)
  assert.equal(row.selected, '')
  assert.deepEqual(row.candidates.map(item => item.key), ['node:actor'])
  assert.match(row.candidates[0].matchReason, /分隔符/)
  assert.equal(previewReferenceReplacement(plan).count, 0)
  assert.throws(() => applyReferenceMatch(g, plan), /选择一张/)
  row.selected = 'node:actor'
  assert.equal(previewReferenceReplacement(plan).count, 2)
  assert.deepEqual(g, before)
  const next = applyReferenceMatch(g, plan)
  assert.equal(get(next, 't').input.split('\n').slice(1).join('\n'), input.replaceAll('林昭-古装.png', '{{图片:actor:人物 林昭 古装}}'))
  assert.deepEqual(g, before)
  assert.deepEqual(applyReferenceMatch(next, prepareReferenceMatch(next, 't', get(next, 't').input)), next)
})

test('短提示词的模糊文件名不会因包含人物名而提前选图，保留普通叙述和原文大小写', () => {
  const input = '参考：林昭-古装.PNG；背景保持原样。'
  const g = graph([source('actor', '人物 林昭'), node('t', 'work', { input })])
  const plan = prepareReferenceMatch(g, 't', input), row = plan.rows[0]
  assert.equal(plan.rows.length, 1)
  assert.equal(row.fuzzy, true)
  assert.equal(row.selected, '')
  row.selected = 'node:actor'
  assert.equal(previewReferenceReplacement(plan).count, 1)
  assert.match(get(applyReferenceMatch(g, plan), 't').input, /参考：\{\{图片:actor:人物 林昭\}\}；背景保持原样。$/)
})

test('少量文字差异和词序变化只提供候选，不把两字人名或不同编号相互猜配', () => {
  const g = graph([source('typo', '人物 欧阳锋'), source('order', '人物 林昭 古装'), source('short', '人物 林强'), source('number', '人物 123'), node('t', 'video')])
  const plan = prepareReferenceMatch(g, 't', '【角色介绍】\n欧阳风：站在远处。\n古装 林昭：造型保持。\n林昭：独立造型参考：林壮.png。\n1234：独立造型参考：124.png。')
  assert.deepEqual(plan.rows.filter(row => row.enabled).map(row => row.candidates[0].key), ['node:typo', 'node:order'])
  assert.ok(plan.rows.filter(row => row.enabled).every(row => row.fuzzy && !row.selected))
  assert.equal(plan.rows.find(row => row.name === '林壮').enabled, false)
  assert.equal(plan.rows.find(row => row.name === '124').enabled, false)
  const numbered = graph([source('a', '造型12'), node('t', 'video')])
  assert.equal(prepareReferenceMatch(numbered, 't', '造型1.png').rows.filter(row => row.enabled).length, 0)
})

test('多个相似版本保留独立候选，取消勾选不会匹配，精确命中优先于模糊候选', () => {
  const g = graph([source('day', '场景 营地石台 日间'), source('night', '场景 营地石台 夜间'), source('exact', '人物 林昭 古装'), source('variant', '人物 林昭 古装 新版'), node('t', 'video')])
  const plan = prepareReferenceMatch(g, 't', '【场景设定】\n参考图：营地石台.png\n【角色介绍】\n林昭：参考图：林昭 古装.png'), row = plan.rows[0]
  assert.deepEqual(row.candidates.map(candidate => candidate.key), ['node:day', 'node:night'])
  assert.equal(row.selected, '')
  assert.equal(plan.rows[1].selected, 'node:exact')
  assert.equal(plan.rows[1].fuzzy, false)
  row.enabled = false
  assert.deepEqual(applyReferenceMatch(g, plan).edges.map(edge => edge.from), ['exact'])
  row.enabled = true; row.selected = 'node:night'
  assert.deepEqual(applyReferenceMatch(g, plan).edges.map(edge => edge.from), ['night', 'exact'])
})

test('模糊匹配不读取网址、已有引用或分镜中的模糊文件名，不改写无文件名的叙述', () => {
  const g = graph([source('a', '人物 欧阳锋'), source('b', '场景 营地 石台'), node('t', 'video')])
  const input = '欧阳风站在营地里。https://example.com/营地石台.png {{图片:old:营地石台.png}}'
  assert.equal(prepareReferenceMatch(g, 't', input).rows.filter(row => row.enabled).length, 0)
  const structured = prepareReferenceMatch(g, 't', '【角色介绍】\n欧阳风：站在远处。\n【分镜脚本】\n参考：营地石台.png')
  assert.deepEqual(structured.rows.filter(row => row.enabled).map(row => row.candidates[0].key), ['node:a'])
  const missingKey = prepareReferenceMatch(g, 't', '【角色介绍】\n{{图片:missing:人物 欧阳锋}}')
  assert.equal(missingKey.rows.filter(row => row.enabled).length, 0)
})

test('模糊候选最多六张，确认时仍检查源图、环路和重复资产', () => {
  const g = graph([...Array.from({ length: 20 }, (_, i) => source('scene' + i, '场景 营地石台 版本' + i)), node('t', 'video')])
  const plan = prepareReferenceMatch(g, 't', '【场景设定】\n参考图：营地石台.png'), row = plan.rows[0]
  assert.equal(row.candidates.length, 6)
  assert.equal(row.selected, '')
  row.selected = 'node:scene0'
  g.edges.push({ from: 't', to: 'scene0' })
  assert.throws(() => applyReferenceMatch(g, plan), /环路/)
  g.edges = []
  get(g, 'scene0').attachments = [image('changed')]
  assert.throws(() => applyReferenceMatch(g, plan), /图片或名称已变化/)
  assert.equal(get(g, 't').input, '')
})

test('不同模糊文件名不偷偷合并成一项，同一文件重复出现可一次确认', () => {
  const g = graph([source('a', '场景 营地石台'), node('t', 'video')])
  const plan = prepareReferenceMatch(g, 't', '营地石台-白天.png；营地石台-夜间.png；营地石台-白天.png')
  assert.equal(plan.rows.length, 2)
  assert.equal(plan.rows[0].filenames.length, 2)
  plan.rows[0].selected = 'node:a'; plan.rows[1].selected = 'node:a'
  assert.throws(() => applyReferenceMatch(g, plan), /同一张图片/)
  plan.rows[1].enabled = false
  assert.equal(previewReferenceReplacement(plan).count, 2)
  assert.match(previewReferenceReplacement(plan).text, /营地石台-夜间.png/)
})
function storyboardGraph(ambiguousScene = false) {
  const people = ['林昭', '林强', '林壮', '林岩', '林织', '林草', '孩子']
  const pictures = people.map((name, i) => node(`p${i}`, 'image', { title: '人物 ' + name, attachments: [image(`p${i}`, `人物 ${name} (2).png`)] }))
  pictures.push(node('day', 'image', { title: '营地·石台前', attachments: [image('day', ambiguousScene ? '场景 营地·石台前 (2).png' : '营地·石台前_一个月后日间.png')] }))
  pictures.push(node('night', 'image', { title: '营地·石台前', attachments: [image('night', ambiguousScene ? '场景 营地·石台前.png' : '营地·石台前_夜前后过渡.png')] }))
  for (const name of ['风', '电', '5', '火', '石', '山', '土', '部落族人', '火堆', '藤皮绳', '网兜']) pictures.push(source(name, name))
  while (pictures.length < 92) pictures.push(source(`extra${pictures.length}`, `其他人物${pictures.length}`))
  return graph([...pictures, node('t', 'video', { input: storyboard })])
}

test('匹配命名前缀和文件名，按正文顺序说明，确认才连线；不含自身、历史或无图块', () => {
  const target = node('t', 'image', { image: { prompt: '张三走入客厅，拿起长剑。', references: [image('own', '道具 长剑.png')] }, attachments: [image('output')] })
  const g = graph([source('a', '人物 张三'), source('b', '场景：客厅'), node('empty', 'image', { title: '长剑' }), target])
  const plan = prepareReferenceMatch(g, 't', target.image.prompt)
  assert.deepEqual(plan.rows.filter(r => r.enabled).map(r => r.name), ['张三', '客厅', '长剑'])
  assert.equal(g.edges.length, 0)
  assert.equal(plan.rows.length, 3)
  const next = applyReferenceMatch(g, plan)
  assert.deepEqual(next.edges.map(e => [e.from, e.to]), [['a', 't'], ['b', 't']])
  assert.equal(get(next, 't').image.prompt, '参考图对应：{{图片:a:人物 张三}} 张三，{{图片:b:场景：客厅}} 客厅，{{参考图:own}} 长剑，\n张三走入客厅，拿起长剑。')
  assert.equal(get(next, 't').instructions, '隐藏指令')
  assert.equal(get(next, 't').attachments, target.attachments)
  assert.equal(get(next, 'a'), g.nodes[0])
  const again = applyReferenceMatch(next, prepareReferenceMatch(next, 't', get(next, 't').image.prompt))
  assert.deepEqual(again, next)
})

test('同名不猜选，未匹配可手动选取并改名，取消项不连线', () => {
  const target = node('t', 'work', { input: '张三走来。' })
  const g = graph([source('a', '张三'), source('b', '张三'), source('c', '上传图片'), target])
  const plan = prepareReferenceMatch(g, 't', target.input)
  assert.equal(plan.rows[0].selected, '')
  assert.throws(() => applyReferenceMatch(g, plan), /选择一张/)
  plan.rows[0].selected = 'node:b'
  plan.rows[1].enabled = true; plan.rows[1].name = '客厅'
  const next = applyReferenceMatch(g, plan)
  assert.deepEqual(next.edges.map(e => e.from), ['b', 'c'])
  assert.match(get(next, 't').input, /上传图片\}\} 客厅，/)
  const repeated = prepareReferenceMatch(next, 't', get(next, 't').input)
  assert.equal(repeated.rows[0].selected, 'node:b')
  assert.equal(repeated.rows[1].name, '客厅')
  assert.deepEqual(applyReferenceMatch(next, repeated), next)
  plan.rows[0].enabled = false
  assert.deepEqual(applyReferenceMatch(g, plan).edges.map(e => e.from), ['c'])
})

test('长名优先且英文有边界，引用标记自身不触发匹配', () => {
  const g = graph([source('a', '张三'), source('b', '张三丰'), source('c', 'Ann'), source('d', 'Anna'), node('t', 'work')])
  const plan = prepareReferenceMatch(g, 't', '张三丰见到 Anna。{{图片:a:张三}}')
  assert.deepEqual(plan.rows.filter(r => r.enabled).map(r => r.name), ['张三丰', 'Anna'])
})

test('已有连线复用、环路禁止；过期图片、重名和重复资产不会部分写入', () => {
  const g = graph([source('a', '张三'), source('b', '客厅'), node('t', 'video')], [{ from: 't', to: 'b' }, { from: 'a', to: 't' }])
  const plan = prepareReferenceMatch(g, 't', '张三 客厅')
  assert.match(plan.rows[1].candidates[0].blocked, /环路/)
  assert.equal(plan.rows[1].enabled, false)
  const next = applyReferenceMatch(g, plan)
  assert.equal(next.edges.length, 2)
  assert.equal(g.edges.length, 2)
  g.nodes[0] = { ...g.nodes[0], attachments: [image('new')] }
  assert.throws(() => applyReferenceMatch(g, plan), /图片或名称已变化/)
  const dup = graph([source('a', '张三'), node('t', 'work', { attachments: [image('a', '另一名称.png')] })])
  assert.throws(() => applyReferenceMatch(dup, prepareReferenceMatch(dup, 't', '张三 另一名称')), /同一张图片/)
})

test('视频上游正文保存为本任务覆盖，同时更新引用连线', () => {
  const g = graph([source('a', '张三'), node('up', 'work', { input: '上游原文' }), node('t', 'video')], [{ from: 'up', to: 't' }])
  const next = applyReferenceMatch(g, prepareReferenceMatch(g, 't', '张三走来'))
  assert.match(get(next, 't').videoInputOverride, /张三走来$/)
  assert.equal(get(next, 'up'), get(g, 'up'))
})

test('分镜中的场景和七个人物文件名全部替换为稳定引用，普通叙述、台词和时间码保持原文', () => {
  const scene = '营地·石台前_一个月后日间'
  const people = ['林昭', '林强', '林壮', '林岩', '林织', '林草', '孩子']
  const input = `【画质与风格】\n16:9横屏，24fps；0—15秒；林昭坐在石台上观察。\n【场景设定】\n四视图对应：${scene}.png；四格为同一空间。\n【角色介绍】\n${people.map(name => `${name}：独立造型参考：${name}.png。`).join('\n')}\n【分镜脚本】\n${[1, 2, 3, 4].map(number => `镜头${number}：视角依据：${scene}.png，林昭与林强观察营地。`).join('\n')}\n🎤 9.4s-13.6s 台词：“火没灭过。五十四个人，名字也都叫顺了。”\n未上传.png`
  const g = graph([source('camp', scene + '.png'), ...people.map((name, i) => source('p' + i, '人物 ' + name)), node('t', 'video', { input })])
  const plan = prepareReferenceMatch(g, 't', input)
  assert.equal(plan.rows.filter(row => row.enabled).length, 8)
  const preview = previewReferenceReplacement(plan)
  assert.equal(preview.count, 12)
  assert.equal(preview.counts.get('node:camp'), 5)
  assert.deepEqual(preview.conflicts, [])
  const next = applyReferenceMatch(g, plan), prompt = get(next, 't').input
  const expectedBody = people.reduce((text, name, i) => text.replaceAll(name + '.png', `{{图片:p${i}:人物 ${name}}}`), input.replaceAll(scene + '.png', `{{图片:camp:${scene}.png}}`))
  assert.equal(prompt.slice(prompt.indexOf('\n') + 1), expectedBody)
  assert.equal(prompt.match(/\{\{图片:camp:/g).length, 6)
  assert.equal(next.edges.length, 8)
  assert.equal(get(g, 't').input, input)
  const reload = JSON.parse(JSON.stringify(next))
  assert.deepEqual(applyReferenceMatch(reload, prepareReferenceMatch(reload, 't', get(reload, 't').input)), reload)
})

test('按当前图片实际文件名匹配改名后的任务，本任务附件与手动对应名同样替换', () => {
  const g = graph([source('a', '营地新版本'), node('t', 'image', { image: { prompt: '场景：a.PNG；人物：张三.JPEG；道具：长剑.webp。', references: [image('own', '人物 张三.jpeg'), image('weapon', '上传文件.webp')] } })])
  const plan = prepareReferenceMatch(g, 't', get(g, 't').image.prompt)
  assert.ok(plan.rows.find(row => row.name === '营地新版本').enabled)
  const weapon = plan.rows.find(row => row.name === '上传文件')
  weapon.enabled = true; weapon.name = '长剑'
  const next = applyReferenceMatch(g, plan)
  assert.equal(get(next, 't').image.prompt.split('\n')[1], '场景：{{图片:a:营地新版本}}；人物：{{参考图:own}}；道具：{{参考图:weapon}}。')
})

test('完整文件名与特殊字符、空格安全替换，保留已有引用、网址、未知文件与长名称', () => {
  const input = '林昭.png；小林昭.png；林昭.png.bak；Ann.PNG；JoAnn.png；A (1)+[古装].WebP；Jane Doe.jpeg\n{{图片:old:林昭.png}} {{附件:Ann.PNG}} https://example.com/林昭.png\n林昭坐着。'
  const g = graph([source('a', '林昭'), source('b', 'Ann'), source('c', 'A (1)+[古装]'), source('d', 'Jane Doe'), node('t', 'work', { input })])
  const plan = prepareReferenceMatch(g, 't', input)
  assert.equal(previewReferenceReplacement(plan).count, 4)
  const body = get(applyReferenceMatch(g, plan), 't').input.split('\n').slice(1).join('\n')
  assert.equal(body, '{{图片:a:林昭}}；小林昭.png；林昭.png.bak；{{图片:b:Ann}}；JoAnn.png；{{图片:c:A (1)+[古装]}}；{{图片:d:Jane Doe}}\n{{图片:old:林昭.png}} {{附件:Ann.PNG}} https://example.com/林昭.png\n林昭坐着。')
})

test('同名图片由所选候选决定，取消勾选不替换；两个不同名称共用文件名时拒绝猜测', () => {
  const g = graph([source('a', '林昭'), source('b', '林昭'), source('c', '营地'), node('t', 'work', { input: '林昭.png，营地.png' })])
  const plan = prepareReferenceMatch(g, 't', get(g, 't').input)
  plan.rows[0].selected = 'node:b'; plan.rows[1].enabled = false
  assert.equal(get(applyReferenceMatch(g, plan), 't').input.split('\n')[1], '{{图片:b:林昭}}，营地.png')
  const sameFile = graph([node('a', 'image', { title: '第一版', attachments: [image('a', '林昭.png')] }), node('b', 'image', { title: '第二版', attachments: [image('b', '林昭.png')] }), node('t', 'work', { input: '林昭.png' })])
  const conflict = prepareReferenceMatch(sameFile, 't', get(sameFile, 't').input)
  assert.equal(conflict.rows.filter(row => row.enabled).length, 2)
  assert.deepEqual(previewReferenceReplacement(conflict).conflicts, ['林昭.png'])
  assert.throws(() => applyReferenceMatch(sameFile, conflict), /对应多张参考图/)
  assert.equal(sameFile.edges.length, 0)
  conflict.rows[1].enabled = false
  assert.equal(previewReferenceReplacement(conflict).count, 1)
})

test('只用当前版本文件名，确认前文件名变化拒绝写入', () => {
  const input = '视角依据：营地.png；林昭.png'
  const a = node('a', 'image', { title: '场景', attachments: [image('old', '旧图.png')], imageCurrentId: 'now', imageHistory: [{ id: 'old', attachment: image('old', '旧图.png') }, { id: 'now', attachment: image('new', '营地.png') }] })
  const g = graph([a, source('b', '林昭'), node('up', 'work', { input }), node('t', 'video')], [{ from: 'up', to: 't' }])
  const plan = prepareReferenceMatch(g, 't', input)
  const next = applyReferenceMatch(g, plan)
  assert.equal(get(next, 'up'), get(g, 'up'))
  assert.match(get(next, 't').videoInputOverride, /视角依据：\{\{图片:a:场景\}\}；\{\{图片:b:林昭\}\}$/)
  a.imageHistory[1].attachment.name = '更新名称.png'
  assert.throws(() => applyReferenceMatch(g, plan), /图片或名称已变化/)
})

test('用户完整分镜与92张图片：仅7名明确角色及日间场景，排除字词误匹配、文字群像与无道具', () => {
  const g = storyboardGraph()
  const plan = prepareReferenceMatch(g, 't', storyboard)
  assert.equal(plan.structured, true)
  assert.deepEqual(plan.rows.filter(row => row.enabled).map(row => row.selected), ['node:day', ...Array.from({ length: 7 }, (_, i) => `node:p${i}`)])
  assert.equal(previewReferenceReplacement(plan).count, 12)
  assert.equal(previewReferenceReplacement(plan).counts.get('node:day'), 5)
  for (const name of ['风', '电', '5', '火', '石', '山', '土', '部落族人', '火堆', '藤皮绳', '网兜']) assert.equal(plan.rows.find(row => row.name === name).enabled, false, name)
  const next = applyReferenceMatch(g, plan)
  assert.equal(next.edges.length, 8)
  assert.equal(next.edges.some(edge => edge.from === 'night'), false)
  const body = get(next, 't').input.split('\n').slice(1).join('\n')
  assert.equal(body.replace(/\{\{图片:day:[^{}]+\}\}/g, '营地·石台前_一个月后日间.png').replace(/\{\{图片:p\d:人物 ([^{}]+)\}\}/g, '$1.png'), storyboard)
  assert.deepEqual(applyReferenceMatch(next, prepareReferenceMatch(next, 't', get(next, 't').input)), next)
})

test('同名营地缺少版本信息时必须核对，选定后替换五处完整场景文件名', () => {
  const g = storyboardGraph(true)
  const plan = prepareReferenceMatch(g, 't', storyboard), scene = plan.rows[0]
  assert.equal(scene.name, '营地·石台前_一个月后日间')
  assert.equal(scene.candidates.length, 2)
  assert.equal(scene.selected, '')
  assert.throws(() => applyReferenceMatch(g, plan), /选择一张参考图/)
  scene.selected = 'node:day'
  assert.equal(previewReferenceReplacement(plan).count, 12)
  const next = applyReferenceMatch(g, plan)
  assert.equal(get(next, 't').input.match(/\{\{图片:day:/g).length, 6)
  assert.deepEqual(applyReferenceMatch(next, prepareReferenceMatch(next, 't', get(next, 't').input)), next)
})

test('介绍区按完整条目和类型匹配，描述里的人物与其他章节文件名不引入图片', () => {
  const input = '【画质与风格】\n电影、强风、火堆，5秒。误导.png\n【场景设定】\n场景名称：客厅；墙上画着张三。\n【角色介绍】\n林昭（S级）：风吹过头发，林强站在背景。\n风（A级）：一位人物；独立造型参考：风.png，不使用道具。\n【道具介绍】\n长剑（A级）：林壮使用的道具。\n【分镜脚本】\n林强拿着绳子，参考：误导.png。'
  const g = graph([source('camp', '场景 客厅'), source('actor', '人物 林昭'), source('wind', '人物 风'), source('sword', '道具 长剑'), source('wrong-kind', '人物 长剑'), ...['林强', '林壮', '张三', '绳子', '误导', '电', '火', '5'].map(name => source(name, name)), node('t', 'video', { input })])
  const plan = prepareReferenceMatch(g, 't', input)
  assert.deepEqual(plan.rows.filter(row => row.enabled).map(row => row.selected), ['node:camp', 'node:actor', 'node:wind', 'node:sword'])
})

test('无介绍的短提示词不从单字和数字猜图，明确文件名仍能匹配单字人物', () => {
  const g = graph(['风', '火', '电', '5', '15', '林昭'].map(name => source(name, name)).concat(node('t', 'work')))
  const plain = prepareReferenceMatch(g, 't', '古风电影，火堆燃烧，1.5倍，15秒，林昭走来。')
  assert.deepEqual(plain.rows.filter(row => row.enabled).map(row => row.name), ['林昭'])
  const explicit = prepareReferenceMatch(g, 't', '参考：风.png，5.jpg。')
  assert.deepEqual(explicit.rows.filter(row => row.enabled).map(row => row.name), ['风', '5'])
})

test('介绍明确但图片缺失时不回退全文匹配，旧的误选说明也不再次自动勾选', () => {
  const g = graph([source('wind', '风'), source('p', '林昭'), node('t', 'video')], [{ from: 'wind', to: 't' }])
  const input = '参考图对应：{{图片:wind:风}} 风，\n【角色介绍】\n林昭：独立造型参考：缺失造型.png。\n【道具介绍】\n本单元无须单独介绍的道具。\n【分镜脚本】\n林昭站在风中。'
  const plan = prepareReferenceMatch(g, 't', input)
  assert.equal(plan.structured, true)
  assert.equal(plan.rows.filter(row => row.enabled).length, 0)
  assert.equal(plan.rows[0].name, '缺失造型')
  assert.match(plan.rows[0].reason, /未找到/)
  assert.equal(g.edges.length, 1)
})

test('分镜格式化前后按完整角色条目匹配，重复匹配不增加卡片或误选文字群像', () => {
  const { formatTaskInput } = load(resolve(root, 'formatTaskInput.ts'))
  const g = storyboardGraph()
  const selected = ['node:day', ...Array.from({ length: 7 }, (_, i) => `node:p${i}`)]
  const formatted = formatTaskInput(storyboard)
  const first = prepareReferenceMatch(g, 't', formatted)
  assert.deepEqual(first.rows.filter(row => row.enabled).map(row => row.selected), selected)
  const matched = applyReferenceMatch(g, prepareReferenceMatch(g, 't', storyboard))
  const prompt = formatTaskInput(get(matched, 't').input)
  const next = prepareReferenceMatch(matched, 't', prompt)
  assert.deepEqual(next.rows.filter(row => row.enabled).map(row => row.selected), selected)
  assert.equal(next.rows.find(row => row.name === '部落族人').enabled, false)
  const saved = applyReferenceMatch(matched, next)
  assert.equal(get(saved, 't').input, prompt)
  assert.deepEqual(saved.edges, matched.edges)
  assert.deepEqual(applyReferenceMatch(saved, prepareReferenceMatch(saved, 't', prompt)), saved)
})

test('已匹配分镜中缺少孩子参考图时只保留一项待选，不重复人物与文字群像', () => {
  const { formatTaskInput } = load(resolve(root, 'formatTaskInput.ts'))
  const g = storyboardGraph();g.nodes=g.nodes.filter(node=>node.id!=='p6')
  const matched=applyReferenceMatch(g,prepareReferenceMatch(g,'t',storyboard))
  const plan=prepareReferenceMatch(matched,'t',formatTaskInput(get(matched,'t').input))
  assert.equal(plan.rows.filter(row=>row.matched).length,8)
  assert.equal(plan.rows.filter(row=>row.enabled).length,7)
  assert.equal(plan.rows.filter(row=>row.name==='孩子').length,1)
  assert.equal(plan.rows.find(row=>row.name==='孩子').enabled,false)
  assert.doesNotThrow(()=>applyReferenceMatch(matched,plan))
})

test('跨行的明确参考优先于姓名猜图，未找到的指定图片不自动替换成同名人物', () => {
  const input='【角色介绍】\n林昭（S级）：0秒；\n服饰：兽皮；\n\n独立造型参考：未找到的夜间造型.png。\n林强（A级）：1秒；\n造型参考：林强.png。\n【道具介绍】\n长剑：手持道具；\n参考图：长剑.webp。\n【分镜脚本】\n林昭拿起另一把剑.png。'
  const g=graph([source('a','人物 林昭'),source('b','人物 林强'),source('c','道具 长剑'),node('t','video')])
  const plan=prepareReferenceMatch(g,'t',input)
  assert.equal(plan.rows.filter(row=>row.matched).length,3)
  assert.deepEqual(plan.rows.filter(row=>row.enabled).map(row=>row.selected),['node:b','node:c'])
  assert.equal(plan.rows.find(row=>row.name==='未找到的夜间造型').selected,'')
  assert.equal(previewReferenceReplacement(plan).count,2)
})

test('没有姓名条目的引用清单保持各自身份，多个同名图片仍需人工核对', () => {
  const g=graph([source('a','人物 林昭'),source('b','人物 林强'),source('c','人物 林昭'),node('t','video')])
  const keyed=prepareReferenceMatch(g,'t','【角色介绍】\n{{图片:a:人物 林昭}}\n{{图片:b:人物 林强}}\n【分镜脚本】\n保持人物造型。')
  assert.deepEqual(keyed.rows.filter(row=>row.enabled).map(row=>row.selected),['node:a','node:b'])
  const ambiguous=prepareReferenceMatch(g,'t','【角色介绍】\n林昭：0秒；\n独立造型参考：林昭.png。')
  assert.equal(ambiguous.rows.filter(row=>row.matched).length,1)
  assert.equal(ambiguous.rows[0].candidates.length,2)
  assert.equal(ambiguous.rows[0].selected,'')
  assert.throws(()=>applyReferenceMatch(g,ambiguous),/选择一张参考图/)
})

// 画布浮层与智能助手的纯逻辑：命令表可用状态与筛选、助手正文排版、修改预览分类。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import ts from 'typescript'
const cache = new Map()
function load(file) {
  file = resolve(file); if (cache.has(file)) return cache.get(file)
  const module = { exports: {} }; cache.set(file, module.exports)
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('module', 'exports', 'require', source)(module, module.exports, name => load(resolve(dirname(file), /\.ts$/.test(name) ? name : name + '.ts')))
  return module.exports
}
const root = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const commands = load(resolve(root, 'pages/storyboard-flow/logic/canvasCommands.ts'))
const text = load(resolve(root, 'components/Agent/logic/text.ts'))
const preview = load(resolve(root, 'components/Agent/logic/preview.ts'))

function source(overrides = {}) {
  const calls = []
  const actions = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) })
  return { calls, value: { mod: 'Ctrl', theme: 'dark', uiHidden: false, readOnly: false, loaded: true, hasNodes: true, selectionCount: 0, selection: { enabled: true, mode: false, imageCount: 0, mergeEnabled: false, canMerge: true }, canMergeImages: true, hasVideoNodes: false, canManage: true, batchEnabled: true, uploadBusy: false, mediaStorage: true, wallet: { amount: '¥12.00', alert: '', syncError: false }, actions, ...overrides } }
}
const byId = (list, id) => list.find(item => item.id === id)

test('命令表覆盖原右上角全部入口，并按当前状态给出可用性', () => {
  const { value, calls } = source()
  const list = commands.buildCanvasCommands(value)
  for (const id of ['search', 'select', 'arrange', 'theme', 'ui', 'group', 'merge-same', 'compare', 'task-defaults', 'doubao', 'canvas-protocol', 'rename', 'storage', 'agent', 'docs', 'wallet', 'batch', 'upload']) assert.ok(byId(list, id), id)
  assert.deepEqual([...new Set(list.map(item => item.group))], [...commands.COMMAND_GROUPS])
  assert.equal(byId(list, 'theme').label, '切换到浅色模式')
  assert.equal(byId(list, 'search').hint, 'Ctrl F')
  assert.equal(byId(list, 'group').disabled, true, '没有选中任务时不能分组')
  assert.equal(byId(list, 'compare').disabled, true, '没有视频任务时不能对比')
  assert.equal(byId(list, 'merge'), undefined, '选中图片不足两张时不显示合并')
  assert.equal(byId(list, 'wallet').hint, '¥12.00'); assert.equal(byId(list, 'wallet').tone, undefined)
  assert.equal(byId(list, 'rename').stay, true, '重命名在窗口内继续输入')
  byId(list, 'add-video').run(); byId(list, 'wallet').run()
  assert.deepEqual(calls, [['addNode', 'video'], ['wallet']])
})

test('选区、余额与权限变化反映到命令表', () => {
  const selected = commands.buildCanvasCommands(source({ selectionCount: 3, selection: { enabled: true, mode: true, imageCount: 2, mergeEnabled: true, canMerge: true }, theme: 'light', uiHidden: true, wallet: { amount: '¥0.00', alert: 'empty', syncError: false } }).value)
  assert.equal(byId(selected, 'group').label, '创建分组（已选 3 个）'); assert.equal(byId(selected, 'group').disabled, false)
  assert.equal(byId(selected, 'merge').label, '合并为多个版本（2 张图片）…')
  assert.equal(byId(selected, 'select').label, '退出框选')
  assert.equal(byId(selected, 'theme').label, '切换到暗色模式')
  assert.equal(byId(selected, 'ui').label, '显示界面')
  assert.equal(byId(selected, 'wallet').hint, '¥0.00 · 余额不足'); assert.equal(byId(selected, 'wallet').tone, 'warn')
  const viewer = commands.buildCanvasCommands(source({ canManage: false, mediaStorage: false }).value)
  for (const id of ['task-defaults', 'doubao', 'canvas-protocol']) assert.equal(byId(viewer, id).disabled, true, id)
  assert.equal(byId(viewer, 'rename'), undefined); assert.equal(byId(viewer, 'storage'), undefined)
  const preview = commands.buildCanvasCommands(source({ readOnly: true }).value)
  for (const id of ['select', 'arrange', 'add-text', 'upload', 'group', 'batch', 'rename']) assert.equal(byId(preview, id), undefined, `样式示例画布不显示 ${id}`)
  assert.ok(byId(preview, 'search') && byId(preview, 'theme') && byId(preview, 'wallet'))
})

test('命令筛选按空格分词匹配标签、分组和关键词，键盘移动跳过不可用项', () => {
  const list = commands.buildCanvasCommands(source().value)
  assert.deepEqual(commands.filterCanvasCommands(list, '整理').map(item => item.id), ['arrange', 'merge-same'])
  assert.deepEqual(commands.filterCanvasCommands(list, '充值').map(item => item.id), ['wallet'])
  assert.deepEqual(commands.filterCanvasCommands(list, '新建 视频').map(item => item.id), ['add-video', 'batch'])
  assert.equal(commands.filterCanvasCommands(list, '  ').length, list.length)
  const items = [{ disabled: false }, { disabled: true }, { disabled: false }]
  assert.equal(commands.nextCommandIndex(items, 0, 1), 2)
  assert.equal(commands.nextCommandIndex(items, 2, 1), 0)
  assert.equal(commands.nextCommandIndex(items, 0, -1), 2)
  assert.equal(commands.nextCommandIndex([{ disabled: true }], 0, 1), -1)
  assert.equal(commands.firstEnabledCommand([{ disabled: true }, { disabled: false }]), 1)
  assert.equal(commands.shortcutModifier('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'), '⌘')
  assert.equal(commands.shortcutModifier('Mozilla/5.0 (Windows NT 10.0)'), 'Ctrl')
  assert.equal(commands.shortcutLabel('⌘', 'K'), '⌘K')
})

test('助手正文排版：段落、列表、标题、代码块与站内文档链接', () => {
  const blocks = text.agentBlocks('## 连接任务\n先选中图片。\n再拖到视频。\n\n- 第一步 **拖动** 连接点\n- 第二步用 `Ctrl+Z` 撤销\n\n1. 打开\n2、关闭\n1.5 秒不是列表\n\n```\nconst a = 1\n```\n查看[连接任务](#/docs?topic=workflow&section=ports)，外链[x](https://example.com)不渲染')
  assert.deepEqual(blocks.map(block => block.type), ['h', 'p', 'ul', 'ol', 'p', 'code', 'p'])
  assert.equal(blocks[1].lines.length, 2)
  assert.deepEqual(blocks[2].items[0], [{ text: '第一步 ' }, { text: '拖动', bold: true }, { text: ' 连接点' }])
  assert.deepEqual(blocks[2].items[1][1], { text: 'Ctrl+Z', code: true })
  assert.equal(blocks[3].items.length, 2)
  assert.equal(blocks[4].lines[0][0].text, '1.5 秒不是列表')
  assert.equal(blocks[5].text, 'const a = 1')
  const link = blocks[6].lines[0].find(part => part.href)
  assert.deepEqual(link, { text: '连接任务', href: '#/docs?topic=workflow&section=ports' })
  assert.ok(!blocks[6].lines[0].some(part => part.href?.startsWith('http')), '外部链接保持纯文本')
  assert.deepEqual(text.agentBlocks('未闭合 **加粗'), [{ type: 'p', lines: [[{ text: '未闭合 **加粗' }]] }])
})

test('修改预览按新增、修改、删除分类计数，状态文字与原卡片一致', () => {
  const summary = preview.summarizePreview(['新建文字任务「A」\n正文：x', '「B」\n标题：B → C', '连接「A」→「C」', '删除「D」及关联连线', '断开「A」→「C」', '分组「组」：A、C', '按现有画布规则整理任务位置', '定位「A」', '选中 1 个任务'])
  assert.deepEqual(summary.counts, { add: 3, change: 2, remove: 2 })
  assert.deepEqual(summary.items[0], { kind: 'add', title: '新建文字任务「A」', detail: '正文：x' })
  assert.deepEqual(summary.items.slice(-2).map(item => item.kind), ['view', 'view'])
  assert.equal(preview.cardStatusText({ status: 'preview', preview: {} }), '等待确认')
  assert.equal(preview.cardStatusText({ status: 'running' }), '正在读取…')
  assert.equal(preview.cardStatusText({ status: 'expired' }), '已中断，未执行的操作已作废')
  assert.equal(preview.cardStatusText({ status: 'applied' }), '已应用')
})

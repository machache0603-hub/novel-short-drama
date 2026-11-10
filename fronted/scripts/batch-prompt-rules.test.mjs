import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import test from 'node:test'
import ts from 'typescript'

const root = fileURLToPath(new URL('../src/pages/storyboard-flow/logic/', import.meta.url)), cache = new Map(), require = createRequire(import.meta.url)
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', js)(name => name.startsWith('.') ? load(resolve(dirname(path), name + '.ts')) : require(name), module, module.exports)
  return module.exports
}
const { analyzeBatchPrompts: analyze, inferBatchExpression: infer, emptyBatchAnalysis, MAX_BATCH_TEXT } = load(resolve(root, 'batchPromptRules.ts'))
const { createBatchPromptAnalyzer } = load(resolve(root, 'batchPromptAnalyzer.ts'))
const base = { text: '', mode: 'manual', expression: '===任务===', samples: '', boundary: 'separator', keepHeading: true, ignoreCase: false, normalizeWidth: false, ignoreMarkdown: false }

test('fixed separator compatibility, BOM/CRLF and literal inline text remain unchanged', () => {
  const result = analyze({ ...base, text: '\uFEFF正文 ===任务=== 中间\r\n第二行\r\n===任务===\r\n下一段' })
  assert.deepEqual(result.prompts, ['正文 ===任务=== 中间\n第二行', '下一段'])
  assert.equal(result.error, ''); assert.equal(result.matches[0].line, 3)
  for (const text of ['===任务===\n正文', '正文\n===任务===', '甲\n===任务===\n===任务===\n乙']) assert.match(analyze({ ...base, text }).error, /为空/)
})
test('manual expressions support letters, Chinese ordinals, names and alternatives with full-line matching', () => {
  const text = '镜头A：森林相遇\n正文里提到镜头B不会切分\n第二行\n场景二：营地争执\n第二段'
  const result = analyze({ ...base, text, boundary: 'heading', expression: '(?:镜头|场景).+：.+' })
  assert.equal(result.prompts.length, 2); assert.equal(result.error, '')
  assert.match(result.prompts[0], /^镜头A：森林相遇\n正文里提到镜头B不会切分\n第二行$/)
  assert.deepEqual(analyze({ ...base, text, boundary: 'heading', keepHeading: false, expression: '(?:镜头|场景).+：.+' }).prompts, ['正文里提到镜头B不会切分\n第二行', '第二段'])
})
test('title at start creates no empty prefix; preamble, empty section and unmatched title block import', () => {
  const rule = { ...base, expression: '分镜.+', boundary: 'heading' }
  assert.deepEqual(analyze({ ...rule, text: '分镜1\n正文' }).prompts, ['分镜1\n正文'])
  for (const text of ['说明\n分镜1\n正文', '分镜1\n分镜2\n正文', '分镜1\n正文\n分镜2', '没有标题']) assert.ok(analyze({ ...rule, text }).error)
  assert.match(analyze({ ...rule, text: '分镜1\n甲\n分镜1\n乙' }).warnings.join(), /重复标题/)
})
test('normalization affects matching only; original heading and prompt content are preserved', () => {
  const result = analyze({ ...base, boundary: 'heading', expression: 'scene A:.+', ignoreCase: true, normalizeWidth: true, ignoreMarkdown: true, text: '### ＳＣＥＮＥ Ａ：开场\n  正文Ａ：全角\n下一行\n## scene a:结尾\n末段' })
  assert.equal(result.error, ''); assert.equal(result.prompts.length, 2)
  assert.match(result.prompts[0], /^### ＳＣＥＮＥ Ａ：开场\n正文Ａ：全角\n下一行$/)
})
test('inference generalizes independent ID and arbitrary title fields, not just digits', () => {
  for (const [samples, fresh] of [
    ['【镜头 A｜森林相遇】\n【镜头 B｜营地争执】', '【镜头 C｜深夜离开】'],
    ['分镜01\n分镜02', '分镜100'],
    ['镜头11\n镜头21', '镜头32'],
    ['第一幕\n第二幕', '第十一幕'],
    ['【分镜：森林相遇】\n【分镜：营地争执】', '【分镜：陌生来客】'],
  ]) {
    const result = analyze({ ...base, mode: 'infer', samples, boundary: 'heading', text: samples.split('\n').map(line => line + '\n正文').join('\n') + '\n' + fresh + '\n新正文' })
    assert.equal(result.error, '', result.expression); assert.equal(result.prompts.length, 3, result.expression)
  }
})
test('inference escapes literals and falls back conservatively when there is no shared structure', () => {
  const derived = infer('[镜头.1+]\n[镜头.2+]', base)
  const regex = new RegExp(`^(?:${derived.expression})$`, 'u')
  assert.equal(regex.test('[镜头.30+]'), true); assert.equal(regex.test('[镜头X30+]'), false)
  const unrelated = infer('开场\n重逢', base)
  assert.ok(unrelated.warnings.length)
  const exact = new RegExp(`^(?:${unrelated.expression})$`, 'u')
  assert.equal(exact.test('其他正文'), false)
  assert.ok(infer('单个样例', base).error)
  assert.ok(infer(Array.from({ length: 9 }, (_, i) => '分镜' + i).join('\n'), base).error)
})
test('invalid/empty regex, size, line and batch limits fail without applying partial results', () => {
  for (const expression of ['[', '(', 'a)|(?:b', '.*', '', 'a\nb', 'a'.repeat(1001)]) assert.ok(analyze({ ...base, expression, text: '正文' }).error)
  assert.ok(analyze({ ...base, text: 'a'.repeat(MAX_BATCH_TEXT + 1) }).error)
  assert.ok(analyze({ ...base, text: '汉'.repeat(Math.ceil(MAX_BATCH_TEXT / 3) + 1) }).error)
  assert.ok(analyze({ ...base, text: '行\n'.repeat(20001) }).error)
  assert.ok(analyze({ ...base, text: Array(101).fill('正文').join('\n===任务===\n') }).error)
})
test('analysis cancels old work, rejects late responses and has a recoverable timeout', async () => {
  const workers = []
  const create = () => { const worker = { terminated: false, postMessage() {}, terminate() { this.terminated = true } }; workers.push(worker); return worker }
  const analyzer = createBatchPromptAnalyzer(create, 0, 35), changes = []
  const off = analyzer.subscribe(() => changes.push(analyzer.snapshot()))
  const first = { ...base, text: '旧正文' }, second = { ...base, text: '新正文' }
  analyzer.analyze(first); await pause(10)
  const late = workers[0].onmessage
  analyzer.analyze(second); assert.equal(workers[0].terminated, true); await pause(10)
  late({ data: analyze(first) }); assert.equal(analyzer.snapshot().pending, true)
  workers[1].onmessage({ data: analyze(second) }); assert.deepEqual(analyzer.snapshot().result.prompts, ['新正文'])
  analyzer.analyze(first); await pause(65)
  assert.match(analyzer.snapshot().result.error, /耗时过长/); assert.equal(workers[2].terminated, true)
  analyzer.analyze(second); await pause(10)
  workers[3].onmessage({ data: emptyBatchAnalysis() }); assert.equal(analyzer.snapshot().pending, false)
  analyzer.analyze(first); analyzer.dispose(); await pause(10)
  assert.equal(workers.length, 4); assert.ok(changes.length > 3); off()
})

// 用真实前端构造函数生成独立图片提交请求，写入后端契约测试夹具；后端测试以严格解码 + 真实 Handler/Service/FS 受理该请求。
// 用法：node scripts/independent-image.contract.mjs [--check]
import assert from 'node:assert/strict'
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url), cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const exports = {}; cache.set(file, exports)
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('exports', 'require', js)(exports, name => name.startsWith('.') ? load([resolve(dirname(file), name), resolve(dirname(file), name) + '.ts'].find(existsSync)) : require(name))
  return exports
}
const input = load(resolve(root, 'src/pages/storyboard-flow/logic/independentImageInput.ts'))
const attachment = (assetId, name) => ({ assetId, name, kind: 'img', mime: 'image/png', size: 68 })
// 与画布真实 FlowNode 相同的字段集合（含仅前端使用的布局/接口字段）。
const base = (id, extra) => ({ id, title: id, icon: '', io: true, x: 120, y: 80, role: 'image', model: 'managed-image:p:gpt-image-2', instructions: '', instr: '', input: '', reads: [], writes: [],
  inputs: [{ id: 'in', name: '输入 1', side: 'left' }], outputs: [{ id: 'out', name: '输出 1', side: 'right' }], taskRevision: 'server_revision_' + id, ...extra })
const source = base('contract_source', { imageCurrentId: 'sv2', attachments: [attachment('contract-source-b', '同名.png')],
  imageHistory: [{ id: 'sv1', source: 'upload', createdAt: '2026-11-15T00:00:00Z', attachment: attachment('contract-source-a', '同名.png') }, { id: 'sv2', source: 'asset', createdAt: '2026-11-15T00:00:01Z', attachment: attachment('contract-source-b', '同名.png') }] })
const target = base('contract_target', { title: '契约图片', image: { prompt: '参考 {{图片:contract_source:同名.png}} 生成', aspectRatio: '1:1', resolution: '1K', quality: 'high', references: [attachment('contract-own-ref', '手选.png')] },
  imageGeneration: { id: 'img_forged', status: 'succeeded' }, imageCategory: 'scene' })
const edges = [{ from: 'contract_source', to: 'contract_target', fromPort: 'out', toPort: 'in', fromSide: 'right', toSide: 'left' }]
const body = input.imageSubmissionRequest('contract_submission_000001', input.independentImageInput('contract_target', [target, source], edges))
const out = resolve(root, '../backend/internal/modules/workflow/app/testdata/independent_image_request.json')
const text = JSON.stringify({ request: body, nodes: [target, source], edges }, null, 2) + '\n'
if (process.argv.includes('--check')) { assert.equal(readFileSync(out, 'utf8'), text, 'contract fixture is stale; rerun without --check'); console.log('contract fixture up to date') }
else { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, text); console.log('wrote', out) }

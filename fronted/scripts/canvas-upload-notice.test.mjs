import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const module = { exports: {} }
new Function('exports', ts.transpileModule(readFileSync(new URL('../src/pages/storyboard-flow/logic/canvasUploadNotice.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module.exports)
const { canvasUploadNotice } = module.exports
const model = 'canvas-protocol:original:seedance-2.0-fast'

test('upload summary separates filename, current cause and every original diagnostic clause', () => {
  const text = '第 1 份参考素材「营地·训练场.png」上传结果待核对；上传 SDK 返回错误（错误码 4000）；HTTP 200；上传子阶段：传输文件；错误分类：详细原因尚不明确'
  const result = canvasUploadNotice(model, text)
  assert.equal(result.subject, '第 1 份 · 营地·训练场.png')
  assert.equal(result.message, '上传 SDK 返回错误（错误码 4000）')
  assert.equal(result.details.lines.join('；'), text)
  assert.doesNotMatch(result.details.lines.join('；'), /额度|审核|格式无效|像素过大/)
})
test('unusual and long filenames stay complete in details and do not consume diagnostic fields', () => {
  const name = '超长「场景；文件」'.repeat(18) + '.png'
  const text = `第 10 份参考素材「${name}」上传结果待核对；等待上传回执超时；首次第 1 份素材上传错误码：4000（HTTP 503）`
  const result = canvasUploadNotice(model, text)
  assert.equal(result.subject, `第 10 份 · ${name}`)
  assert.equal(result.message, '等待上传回执超时')
  assert.equal(result.details.lines.join('；'), text)
})
test('legacy upload notices without a diagnostic keep the original text and a neutral summary', () => {
  const text = '第 1 份参考素材「旧图.png」上传结果待核对'
  const result = canvasUploadNotice(model, text)
  assert.match(result.message, /尚未确认/)
  assert.deepEqual(result.details.lines, [text])
})
test('API, native components and other failures keep their existing presentation', () => {
  const text = '第 1 份参考素材「图.png」上传结果待核对；上传 SDK 返回错误'
  for (const ref of [undefined, 'browser:pool:seedance-2.0-fast', 'browser:personal:seedance-2.0-fast', 'api-model']) assert.equal(canvasUploadNotice(ref, text), undefined)
  for (const text of [undefined, '', '视频生成失败', '参考素材上传结果待核对，不会重复上传']) assert.equal(canvasUploadNotice(model, text), undefined)
})

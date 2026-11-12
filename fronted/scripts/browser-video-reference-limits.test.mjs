import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const code = ts.transpileModule(readFileSync('src/pages/storyboard-flow/logic/videoModes.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
const module = { exports: {} }
const adapter = { exports: {} }
new Function('module', 'exports', ts.transpileModule(readFileSync('src/pages/storyboard-flow/logic/videoExecutionAdapters.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(adapter, adapter.exports)
new Function('module', 'exports', 'require', code)(module, module.exports, name => name === './videoExecutionAdapters' ? adapter.exports : {})
const { videoReferenceLimits, referenceFileError, BROWSER_VIDEO_REFERENCE_HINT } = module.exports
test('personal account uploads accept 10MB and retain independent count and size limits', () => {
  const limits = videoReferenceLimits({ protocol: 'doubao-browser' })
  const file = { type: 'image/png', size: 10 * 1024 * 1024 }
  assert.equal(referenceFileError([file], limits), '')
  assert.equal(referenceFileError(Array(9).fill(file), limits), '')
  assert.match(referenceFileError(Array(10).fill(file), limits), /9/)
  assert.match(referenceFileError([{ ...file, size: 31 * 1024 * 1024 }], limits), /30MB/)
  assert.match(referenceFileError([file], videoReferenceLimits({ protocol: 'autodl-minimax-h3' })), /5MB/)
  assert.match(BROWSER_VIDEO_REFERENCE_HINT, /本站.*30MB.*200MB/)
})

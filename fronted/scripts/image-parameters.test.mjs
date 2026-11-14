import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { createRequire } from 'node:module'

const module = { exports: {} }
const source = readFileSync(new URL('../src/pages/storyboard-flow/logic/imageParameters.ts', import.meta.url), 'utf8')
const require = createRequire(import.meta.url)
new Function('module', 'exports', 'require', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module, module.exports, name => name === './imageReferenceLimits' ? require('../src/pages/storyboard-flow/logic/imageReferenceLimits.ts') : require(name))
const { imageParameterView } = module.exports
const capabilities = { resolutions: ['1K', '2K', '4K'], aspectRatios: ['1:1', '16:9', '9:16'], qualities: ['auto'], maxReferences: 14, defaultResolution: '1K', aspectRatiosByResolution: { '1K': ['1:1'], '2K': ['1:1', '16:9', '9:16'], '4K': ['1:1', '16:9', '9:16'] } }

test('impossible saved combination blocks submission without changing paid tier', () => {
  const config = { aspectRatio: '16:9', resolution: '1K' }
  const result = imageParameterView({ capabilities }, config, 0, false)
  assert.match(result.parameterError, /1K.*16:9/)
  assert.equal(result.resolution, '1K')
  assert.deepEqual(config, { aspectRatio: '16:9', resolution: '1K' })
  assert.equal(result.resolutions.find(o => o.value === '1K').disabled, true)
  assert.equal(result.resolutions.find(o => o.value === '2K').disabled, false)
  assert.equal(result.ratios.find(o => o.value === '16:9').disabled, true)
  assert.equal(imageParameterView({ capabilities }, { ...config, resolution: '2K' }, 0, false).parameterError, '')
  assert.equal(imageParameterView({ capabilities }, { ...config, aspectRatio: '1:1' }, 0, false).parameterError, '')
})

test('legacy/translated capabilities retain their own size contract; explicit empty blocks all', () => {
  const legacy = { ...capabilities, aspectRatiosByResolution: undefined }
  assert.equal(imageParameterView({ capabilities: legacy }, { aspectRatio: '16:9', resolution: '1K' }, 0, false).parameterError, '')
  const none = { ...capabilities, aspectRatiosByResolution: { '1K': [] } }
  assert.match(imageParameterView({ capabilities: none }, { aspectRatio: '1:1', resolution: '1K' }, 0, false).parameterError, /不支持/)
})

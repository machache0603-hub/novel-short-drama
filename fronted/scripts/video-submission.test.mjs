import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const code = ts.transpileModule(readFileSync('src/pages/storyboard-flow/logic/useVideoSubmission.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
const module = { exports: {} }
const adapter = { exports: {} }
new Function('module', 'exports', ts.transpileModule(readFileSync('src/pages/storyboard-flow/logic/videoExecutionAdapters.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(adapter, adapter.exports)
new Function('module', 'exports', 'require', code)(module, module.exports, name => { if (name === './videoExecutionAdapters') return adapter.exports; throw Error('Unexpected dependency '+name) })
const { useVideoSubmission } = module.exports
const node = { runDisabled: false, statusCls: 'stIdle', error: '' }
const view = { canGenerate: true, generationLabel: '生成视频', generationHint: '仅生成当前视频' }
const flow = { runStarting: false, referenceUploading: false, saving: true }
const composer = { loading: false, restoring: false, pastingImages: false }

test('paused browser task explains how to retry and keeps the card control visible', () => {
  const paused = useVideoSubmission({...node, videoPaused:true, runDisabled:true}, {...view,canGenerate:false}, flow, composer, '')
  assert.equal(paused.disabled, true)
  assert.equal(paused.statusLabel, '已暂停')
  assert.match(paused.hint, /结束本次任务后重新发送/)
  assert.equal(paused.cardMessage, '', 'editor must not cover the task card stop button')
  assert.equal(useVideoSubmission(node, view, flow, composer, '').disabled, false)
})

test('paused canvas protocol refers to its original EXE or Chrome client and keeps recovery controls visible', () => {
  const paused = useVideoSubmission({...node,modelRef:'canvas-protocol:device:seedance-2.0-fast',videoPaused:true,runDisabled:true}, {...view,canGenerate:false}, flow, composer, '')
  assert.match(paused.hint,/EXE.*Chrome/)
  assert.equal(paused.cardMessage,'')
})

test('autosave does not disable video submission; actual submission blocks repeat clicks with a visible reason', () => {
  const idle = useVideoSubmission(node, view, flow, composer, '')
  assert.equal(idle.disabled, false)
  assert.equal(idle.notice, '')
  const submitting = useVideoSubmission(node, view, { ...flow, runStarting: true }, composer, '')
  assert.equal(submitting.disabled, true)
  assert.equal(submitting.label, '提交中…')
  assert.equal(submitting.hint, submitting.notice)
  assert.equal(submitting.noticeKind, 'status')
  assert.equal(submitting.canChangeMode, false)
})

test('each legitimate blocker explains why sending is unavailable, and releasing it enables sending', () => {
  for (const [nodePatch, viewPatch, flowPatch, composerPatch, referenceError, expected] of [
    [{runDisabled: true, statusCls: 'stRunning'}, {canGenerate: false}, {}, {}, '', /当前视频正在生成/],
    [{runDisabled: true}, {canGenerate: false}, {}, {}, '', /当前画布还有任务/],
    [{}, {}, {referenceUploading: true}, {}, '', /素材正在上传/],
    [{}, {}, {}, {pastingImages: true}, '', /素材正在上传/],
    [{}, {}, {}, {loading: true}, '', /读取任务正文/],
    [{}, {}, {}, {restoring: true}, '', /恢复任务正文/],
    [{}, {canGenerate: false, generationHint: '请先选择可用模型'}, {}, {}, '', /可用模型/],
    [{}, {canGenerate: false, generationHint: '请选择有效时长'}, {}, {}, '', /有效时长/],
    [{}, {}, {}, {}, '请先选择参考图', /参考图/],
  ]) {
    const result = useVideoSubmission({...node,...nodePatch}, {...view,...viewPatch}, {...flow,...flowPatch}, {...composer,...composerPatch}, referenceError)
    assert.equal(result.disabled, true)
    assert.match(result.notice, expected)
    assert.equal(result.hint, result.notice)
  }
  assert.equal(useVideoSubmission(node, view, flow, composer, '').disabled, false)
})

test('previous generation failure stays visible but does not prevent retry', () => {
  const result = useVideoSubmission({...node,error:'本站生成暂时失败，请重试。'}, view, flow, composer, '')
  assert.equal(result.disabled, false)
  assert.equal(result.noticeKind, 'error')
  assert.match(result.notice, /失败/)
})

test('active image processing disables sending with its name and clears automatically', () => {
  const runActivityHint = '图片任务「营地」正在处理，完成后可继续生成。'
  const waiting = useVideoSubmission(node, view, { ...flow, runActivityHint }, composer, '')
  assert.equal(waiting.disabled, true)
  assert.equal(waiting.noticeKind, 'status')
  assert.equal(waiting.hint, runActivityHint)
  assert.equal(waiting.statusLabel, '等待其他任务')
  assert.equal(useVideoSubmission(node, view, { ...flow, runActivityHint: '' }, composer, '').disabled, false)
})

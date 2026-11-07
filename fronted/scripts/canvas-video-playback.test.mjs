import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../src/pages/storyboard-flow/logic/canvasVideoPlayback.ts', import.meta.url), 'utf8')
const module = { exports: {} }
const shared = { exports: {} }
new Function('exports', ts.transpileModule(readFileSync(new URL('../src/utils/mediaPlayback.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(shared.exports)
new Function('exports', 'require', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(module.exports, () => shared.exports)
const { claimCanvasVideo, releaseCanvasVideo, pauseCanvasVideo, videoTime } = module.exports

test('switching cards pauses the old video; its late pause event cannot release the new player', () => {
  let firstPauses = 0, secondPauses = 0
  const first = { pause() { firstPauses++ } }, second = { pause() { secondPauses++ } }
  claimCanvasVideo(first)
  claimCanvasVideo(first)
  assert.equal(firstPauses, 0, 'a repeated play event must not pause the same video')
  claimCanvasVideo(second)
  assert.equal(firstPauses, 1)
  releaseCanvasVideo(first)
  pauseCanvasVideo()
  assert.equal(secondPauses, 1, 'opening another viewer still pauses the current card')
  releaseCanvasVideo(second)
  pauseCanvasVideo()
  assert.equal(secondPauses, 1, 'unmounted videos must not remain registered')
})

test('playback time stays readable before metadata, during playback and past one minute', () => {
  for (const value of [NaN, Infinity, -1, 0]) assert.equal(videoTime(value), '0:00')
  assert.equal(videoTime(15.9), '0:15')
  assert.equal(videoTime(65), '1:05')
})

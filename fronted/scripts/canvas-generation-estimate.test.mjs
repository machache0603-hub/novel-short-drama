import test from 'node:test'
import assert from 'node:assert/strict'
import { estimatedGenerationPercent, advanceGenerationPercent, validGenerationEstimate } from '../../packages/canvas-protocol/generation-estimate.ts'

test('generation estimate matches the official page formula and stops at 99', () => {
  for (const [elapsed, expected] of [[0,0],[30000,43],[60000,67],[120000,89],[240000,98],[12000000,99]]) {
    assert.equal(estimatedGenerationPercent(elapsed, 120000), expected)
  }
  let previous = 0
  for (let elapsed = 0; elapsed < 1200000; elapsed += 300) {
    const current = estimatedGenerationPercent(elapsed,120000)
    assert.ok(current >= previous && current <= 99)
    previous = current
  }
})

test('local progress uses a monotonic interval and retains the highest value', () => {
  const value = { key: 'original-generation', elapsedMs: 30000, averageMs: 120000 }
  assert.equal(advanceGenerationPercent(value,1000,31000),67)
  assert.equal(advanceGenerationPercent(value,1000,0,80),80)
  const oldNow = Date.now
  try {
    Date.now = () => -999999999999
    assert.equal(advanceGenerationPercent(value,1000,31000),67)
  } finally { Date.now = oldNow }
})

test('old and malformed projections cannot enable an estimated timer', () => {
  for (const value of [undefined, {}, {key:'',elapsedMs:1,averageMs:2}, {key:'x',elapsedMs:-1,averageMs:2}, {key:'x',elapsedMs:NaN,averageMs:2}, {key:'x',elapsedMs:1,averageMs:0}]) assert.equal(validGenerationEstimate(value),false)
  assert.equal(validGenerationEstimate({key:'x',elapsedMs:0,averageMs:120000}),true)
})

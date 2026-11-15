'use strict';
// 只汇总已记录的本机回环验收，不发送网络请求。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const workAt = process.argv.indexOf('--work'), tagAt = process.argv.indexOf('--tag'), baselineTagAt = process.argv.indexOf('--baseline-tag');
const work = workAt >= 0 ? path.resolve(process.argv[workAt + 1]) : path.join(require('node:os').tmpdir(), 'novel-canvas-speedup-20261115');
const tag = tagAt >= 0 ? process.argv[tagAt + 1] : 'first';
const baselineTag = baselineTagAt >= 0 ? process.argv[baselineTagAt + 1] : 'first';
const sha = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
const taskCount = value => Object.entries(value.byKind).filter(([key]) => ['job','event','permit','reference','result'].includes(key)).reduce((sum, [,row]) => sum + row.count, 0);
function numeric(values) {
  const sorted = values.slice().sort((a, b) => a - b), n = sorted.length;
  return { min: sorted[0], median: n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2, max: sorted[n - 1] };
}
function read(runtime, kind, suite) {
  const filename = path.join(work, `stage1-${runtime}-${kind}-${suite}-${kind === 'baseline' ? baselineTag : tag}.log`);
  const entries = fs.readFileSync(filename, 'utf8').split(/\r?\n/).filter(line => line.startsWith('{')).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const value = entries.find(row => suite === 'references' ? row.referenceCount === 11 : row.passed === true && row.checks);
  assert.ok(value, 'Missing successful fixture report: ' + filename);
  const directory = value.directory || path.dirname(value.screenshot);
  const generation = suite === 'suite' ? JSON.parse(fs.readFileSync(path.join(directory, 'generation-poll.json'), 'utf8')) : undefined;
  return { filename, logSha256: sha(fs.readFileSync(filename)), directory, value, generation };
}
const runtimes = [];
for (const runtime of ['desktop','bridge']) {
  const before = read(runtime, 'baseline', 'references'), after = read(runtime, 'current', 'references');
  const oldSuite = read(runtime, 'baseline', 'suite'), newSuite = read(runtime, 'current', 'suite');
  assert.equal(before.value.baseline, true); assert.equal(after.value.baseline, false);
  assert.equal(before.value.peakUploads, 11); assert.equal(after.value.peakUploads, 11);
  assert.deepEqual(after.value.registrationOrder, Array.from({ length: 11 }, (_, i) => i));
  assert.equal(oldSuite.generation.generationPercentEvents, 1); assert.ok(oldSuite.generation.upstream.observerPages > 0);
  assert.equal(newSuite.generation.generationPercentEvents, 0); assert.equal(newSuite.generation.upstream.observerPages, 0);
  assert.equal(newSuite.generation.upstream.progressPageReads, 0); assert.equal(newSuite.generation.upstream.progressPolls, 3);
  const stages = {};
  for (const key of ['downloadMs','pageTransferMs','pageValidationMs','sdkUploadMs']) {
    stages[key] = { baseline: numeric(before.value.timings.map(row => row[key])), current: numeric(after.value.timings.map(row => row[key])) };
  }
  runtimes.push({ runtime: after.value.runtime,
    referenceWebsite: { baseline: before.value.website, current: after.value.website,
      baselineTaskRequests: taskCount(before.value.website), currentTaskRequests: taskCount(after.value.website),
      note: 'Task requests are job GET/events/permit/reference/result; raw totals also contain connection-level claim/connection calls.' },
    referenceWallMs: { baseline: before.value.website.wallMs, current: after.value.website.wallMs },
    preparedReferencesMs: { baseline: before.value.preparedReferencesMs, current: after.value.preparedReferencesMs },
    stages, sdkAlreadyParallel: true, peakUploads: { baseline: before.value.peakUploads, current: after.value.peakUploads },
    generation: { baseline: oldSuite.generation, current: newSuite.generation,
      baselineTaskRequests: taskCount(oldSuite.generation.website), currentTaskRequests: taskCount(newSuite.generation.website),
      note: 'Old completion remains gated by its original 37.5% observer event; the new fixture completes from the third original-node read. These are compatibility checks, not a normalized throughput benchmark.' },
    protectionChecks: { baseline: oldSuite.value.checks.length, current: newSuite.value.checks.length },
    evidence: [before, after, oldSuite, newSuite].map(row => ({ log: row.filename, sha256: row.logSha256, directory: row.directory })) });
}
const result = { baselineCommit: 'e9a1b335', runtimes, source: 'isolated loopback fixtures with tiny local PNG/MP4 bytes and 900..1200ms injected SDK delays',
  notProductionSpeedMeasurement: true, realUpload: false, realGeneration: false, productionBusinessRequests: 0 };
const output = path.join(work, `stage1-browser-comparison-${tag}.json`);
fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, output, runtimes: runtimes.map(row => ({ runtime: row.runtime,
  references: [row.referenceWebsite.baselineTaskRequests, row.referenceWebsite.currentTaskRequests],
  rawWebsite: [row.referenceWebsite.baseline.total, row.referenceWebsite.current.total],
  preparedReferencesMs: row.preparedReferencesMs, generationTaskRequests: [row.generation.baselineTaskRequests, row.generation.currentTaskRequests], checks: row.protectionChecks })) }));

'use strict';
// 仅供隔离浏览器夹具共享，不接入生产请求或产品运行路径。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function capabilities(root, runtime) {
  const host = fs.readFileSync(path.join(root, runtime === 'electron' ? 'clients/desktop-canvas-helper/app/executor.cjs' : 'extensions/doubao-canvas-bridge/background.js'), 'utf8');
  return { workerRuntime: fs.existsSync(path.join(root, 'packages/canvas-protocol/worker-runtime.js')) && host.includes('worker-runtime'),
    parallelReferences: /parallelReferences\s*:\s*true/.test(host) };
}
function track(rows, request, response, job) {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  const match = pathname.match(/\/jobs\/([^/]+)/);
  const kind = pathname.endsWith('/claim-next') ? 'claim' : pathname.endsWith('/events') ? 'event' : pathname.endsWith('/permit') ? 'permit'
    : pathname.includes('/references/') ? 'reference' : pathname.endsWith('/result') ? 'result' : match ? 'job' : pathname.endsWith('/pair') ? 'pair' : 'connection';
  const row = { kind, method: request.method, jobId: match ? decodeURIComponent(match[1]) : job?.id, phase: job?.phase, startedAt: Date.now() };
  rows.push(row);
  response.once('finish', () => { row.completedAt = Date.now(); row.durationMs = row.completedAt - row.startedAt; row.status = response.statusCode; });
  return row;
}
function summarize(rows, jobId) {
  const selected = rows.filter(row => row.jobId === jobId), byKind = {};
  for (const row of selected) {
    const value = byKind[row.kind] ||= { count: 0, totalMs: 0, maxMs: 0 };
    value.count++; value.totalMs += row.durationMs || 0; value.maxMs = Math.max(value.maxMs, row.durationMs || 0);
  }
  const first = Math.min(...selected.map(row => row.startedAt)), last = Math.max(...selected.map(row => row.completedAt || row.startedAt));
  const generating = selected.find(row => row.eventPhase === 'generating');
  const task = selected.filter(row => ['job','event','permit','reference','result'].includes(row.kind));
  return { total: selected.length, byKind, wallMs: selected.length ? last - first : 0,
    taskTotal: task.length, connectionLevelTotal: selected.length - task.length,
    beforeGenerating: generating ? selected.filter(row => row.startedAt <= generating.startedAt).length : null,
    duringGenerating: generating ? selected.filter(row => row.startedAt > generating.startedAt && row.phase === 'generating').length : null,
    taskBeforeGenerating: generating ? task.filter(row => row.startedAt <= generating.startedAt).length : null,
    taskDuringGenerating: generating ? task.filter(row => row.startedAt > generating.startedAt && row.phase === 'generating').length : null };
}
function referenceReport({ root, sourceRoot, runtime, fixtures, job, reads, readTimes, nativeUploads, registrations, events, permits, peakUploads, directory, requests, sourceCapabilities, upstream }) {
  const report = require(path.join(root, 'packages/canvas-protocol/tests/reference-concurrency-report.cjs')).report({ runtime,
    baseline: !sourceCapabilities.parallelReferences, fixtures, job, reads, readTimes, nativeUploads, registrations, events, permits, peakUploads, directory });
  const completionOrder = [...nativeUploads].sort((a, b) => a.completedAt - b.completedAt).map(value => value.index);
  if (sourceCapabilities.parallelReferences) assert.notDeepEqual(completionOrder, fixtures.map(value => value.reference.referenceIndex), 'different fixture delays must actually produce out-of-order SDK receipts');
  if (sourceCapabilities.workerRuntime) {
    assert.equal(upstream.observerPages, 0, 'new client must not open an observer page');
    assert.equal(events.filter(value => value.generationPercent != null).length, 0, 'new client must not upload page percentages');
  }
  const registered = events.find(value => value.checkpoint?.references?.length === fixtures.length && value.checkpoint.references.every(row => row.phase === 'registered'));
  const first = Math.min(...requests.filter(row => row.jobId === job.id).map(row => row.startedAt));
  return { ...report, baseline: sourceRoot !== root, legacySerialBaseline: !sourceCapabilities.parallelReferences, sourceCapabilities,
    completionOrder, registrationOrder: job.checkpoint.references.map(value => value.referenceIndex), website: summarize(requests, job.id), upstream,
    preparedReferencesMs: registered ? registered.observedAt - first : null };
}
function write(directory, filename, value) { fs.writeFileSync(path.join(directory, filename), JSON.stringify(value, null, 2) + '\n'); }
module.exports = { capabilities, track, summarize, referenceReport, write };

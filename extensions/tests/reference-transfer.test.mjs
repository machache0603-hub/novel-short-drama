import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { downloadReference, referenceChunk, REFERENCE_CHUNK, REFERENCE_LIMIT } from '../doubao-browser/reference-download.js'
import { preparationFailure } from '../doubao-browser/preparation-errors.js'
import { preparationStatus } from '../doubao-browser/preparation-status.js'

test('19.6MB reference is streamed intact and each message stays below 700KB', async () => {
  const bytes = new Uint8Array(19573215)
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251
  let offset = 0, decoded = false; const progress = []
  const blob = await downloadReference('https://canvas.example/reference', 'private', {
    fetchFile: async (_url, init) => {
      assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error')
      return new Response(new ReadableStream({ pull(c) { if (offset === bytes.length) { c.close(); return }; const end = Math.min(offset + 65000, bytes.length); c.enqueue(bytes.slice(offset, end)); offset = end } }), { headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) } })
    },
    decode: async b => { assert.equal(b.size, bytes.length); decoded = true },
    onProgress: p => progress.push(p.receivedBytes),
  })
  assert.ok(decoded); assert.equal(progress.at(-1), bytes.length)
  const chunks = []
  for (let at = 0; at < blob.size; at += REFERENCE_CHUNK) {
    const chunk = await referenceChunk(blob, at)
    assert.ok(chunk.base64.length < 700000)
    chunks.push(Buffer.from(chunk.base64, 'base64'))
  }
  assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes))
})

test('progressing slow download resets inactivity timer; stalled read reports timeout', async () => {
  let i = 0
  const slow = await downloadReference('https://canvas.example/ref', '', {
    idleMs: 100, totalMs: 1000, decode: async () => {},
    fetchFile: async () => new Response(new ReadableStream({ async pull(c) { await wait(25); if (++i > 8) c.close(); else c.enqueue(new Uint8Array(8)) } }), { headers: { 'Content-Type': 'image/png' } }),
  })
  assert.equal(slow.size, 64)
  await assert.rejects(downloadReference('https://canvas.example/ref', '', {
    idleMs: 10, totalMs: 1000, decode: async () => {},
    fetchFile: async (_u, { signal }) => new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))) } }), { headers: { 'Content-Type': 'image/png' } }),
  }), /reference_timeout/)
})

test('size, truncated bytes, wrong MIME and decoding failures stay distinct', async () => {
  for (const [response, decode, reason] of [
    [new Response('x', { headers: { 'Content-Length': String(REFERENCE_LIMIT + 1) } }), async () => {}, 'reference_size'],
    [new Response('x', { headers: { 'Content-Type': 'image/png', 'Content-Length': '9' } }), async () => {}, 'reference_download'],
    [new Response('<html>'), async () => {}, 'reference_decode'],
    [new Response('x', { headers: { 'Content-Type': 'image/png' } }), async () => { throw Error('invalid image') }, 'reference_decode'],
  ]) await assert.rejects(downloadReference('https://canvas.example/ref', '', { fetchFile: async () => response, decode }), new RegExp(reason))
})

test('diagnostic labels contain stage and reference number, never raw exceptions', () => {
  assert.equal(preparationFailure(new Error('private https://secret.example/token')).code, 'connection')
  const label = preparationStatus({ errorCode: 'reference_timeout', preparation: { referenceNumber: 2 } }, { references: [1, 2, 3] })
  assert.match(label, /第 2\/3 张参考图/); assert.match(label, /读取超时/); assert.doesNotMatch(label, /控件/)
})

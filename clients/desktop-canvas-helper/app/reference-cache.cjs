'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

// 本机参考图内容缓存：只以网站下发的 SHA256 与大小认图，不按文件名或电脑路径认图，不扫描其他目录。
// 命中前重新核对字节；同一内容同时被多个任务需要时只下载一次；全局限制同时从网站下载的数量。
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const MIN_MAX_BYTES = 256 * 1024 * 1024;
const MAX_MAX_BYTES = 200 * 1024 * 1024 * 1024;
const DEFAULT_DOWNLOADS = 3;
const SHA = /^[a-f0-9]{64}$/;
const CHANGE_DELAY_MS = 100;

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function stopped() { return Object.assign(Error('stopped'), { reason: 'stopped' }); }
function checkSignal(signal) { if (signal?.aborted) throw stopped(); }

function createLimiter(limit) {
  let active = 0;
  const queue = [];
  const next = () => {
    while (active < limit && queue.length) {
      const item = queue.shift();
      item.signal?.removeEventListener('abort', item.abort);
      if (item.signal?.aborted) { item.reject(stopped()); continue; }
      active++; item.resolve();
    }
  };
  return async (run, signal) => {
    checkSignal(signal);
    await new Promise((resolve, reject) => {
      const item = { resolve, reject, signal };
      item.abort = () => { const index = queue.indexOf(item); if (index >= 0) { queue.splice(index, 1); reject(stopped()); next(); } };
      queue.push(item); signal?.addEventListener('abort', item.abort, { once: true }); next();
    });
    try { checkSignal(signal); return await run(); } finally { active--; next(); }
  };
}

function validSettings(value = {}, defaultDirectory) {
  const enabled = value.enabled !== false;
  // 同会话复用已上传素材尚未经真实豆包验证，默认关闭，由用户在界面开启。
  const reuseUploads = value.reuseUploads === true;
  const directory = typeof value.directory === 'string' && value.directory.trim() ? path.resolve(value.directory.trim()) : defaultDirectory;
  const maxBytes = Number.isSafeInteger(value.maxBytes) && value.maxBytes >= MIN_MAX_BYTES && value.maxBytes <= MAX_MAX_BYTES ? value.maxBytes : DEFAULT_MAX_BYTES;
  if (!path.isAbsolute(directory)) throw Error('invalid_reference_cache_directory');
  return { enabled, reuseUploads, directory, maxBytes };
}

function createReferenceCache({ settingsFile, defaultDirectory, downloads = DEFAULT_DOWNLOADS, onChange } = {}) {
  let settings = validSettings({}, defaultDirectory);
  const inflight = new Map();
  const inUse = new Map();
  const limit = createLimiter(downloads);
  let pruning = Promise.resolve();
  let changeTimer;
  const changed = () => {
    if (!onChange || changeTimer) return;
    changeTimer = setTimeout(() => {
      changeTimer = undefined;
      try { Promise.resolve(onChange()).catch(() => {}); } catch {}
    }, CHANGE_DELAY_MS);
    changeTimer.unref?.();
  };
  const file = sha => path.join(settings.directory, sha.slice(0, 2), sha + '.bin');
  const hold = sha => { inUse.set(sha, (inUse.get(sha) || 0) + 1); return () => { const count = (inUse.get(sha) || 1) - 1; if (count > 0) inUse.set(sha, count); else inUse.delete(sha); }; };

  async function load() {
    if (!settingsFile) return settings;
    try { settings = validSettings(JSON.parse(await fs.readFile(settingsFile, 'utf8')), defaultDirectory); }
    catch (error) { if (error.code !== 'ENOENT') settings = validSettings({}, defaultDirectory); }
    return settings;
  }
  async function writeSettings(next) {
    if (!settingsFile) return;
    await fs.mkdir(path.dirname(settingsFile), { recursive: true });
    const temp = settingsFile + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
    await fs.writeFile(temp, JSON.stringify({ schemaVersion: 1, enabled: next.enabled, reuseUploads: next.reuseUploads, directory: next.directory === defaultDirectory ? '' : next.directory, maxBytes: next.maxBytes }), { mode: 0o600 });
    await fs.rename(temp, settingsFile);
  }
  async function configure(input = {}) {
    const next = validSettings({ ...settings, ...input, directory: Object.hasOwn(input, 'directory') ? input.directory : settings.directory }, defaultDirectory);
    if (next.enabled && (next.directory !== settings.directory || !settings.enabled)) {
      // 目录必须可写；不可写时保持原设置，不让任务改用不可用位置。
      await fs.mkdir(next.directory, { recursive: true });
      const probe = path.join(next.directory, '.write-check-' + crypto.randomUUID());
      await fs.writeFile(probe, 'ok'); await fs.rm(probe, { force: true });
    }
    await writeSettings(next);
    settings = next;
    changed();
    if (settings.enabled) prune().catch(() => {});
    return state();
  }
  async function entries() {
    const out = [];
    let shards;
    try { shards = await fs.readdir(settings.directory, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return out; throw error; }
    for (const shard of shards) {
      if (!shard.isDirectory() || !/^[a-f0-9]{2}$/.test(shard.name)) continue;
      for (const name of await fs.readdir(path.join(settings.directory, shard.name)).catch(() => [])) {
        const sha = name.endsWith('.bin') ? name.slice(0, -4) : '';
        if (!SHA.test(sha)) continue;
        const stat = await fs.stat(path.join(settings.directory, shard.name, name)).catch(() => null);
        if (stat?.isFile()) out.push({ sha, size: stat.size, used: stat.mtimeMs });
      }
    }
    return out;
  }
  // 超出上限时删除最久未使用的内容；正在使用或下载中的内容不删。
  function prune() {
    pruning = pruning.catch(() => {}).then(async () => {
      const list = await entries();
      let total = list.reduce((sum, item) => sum + item.size, 0);
      for (const item of list.sort((a, b) => a.used - b.used)) {
        if (total <= settings.maxBytes) break;
        if (inUse.has(item.sha) || inflight.has(item.sha)) continue;
        try { await fs.rm(file(item.sha), { force: true }); total -= item.size; changed(); } catch {}
      }
    });
    return pruning;
  }
  async function readLocal(reference, signal) {
    let bytes;
    try { bytes = await fs.readFile(file(reference.sha256), { signal }); } catch { return; }
    checkSignal(signal);
    if (bytes.length === reference.size && sha256(bytes) === reference.sha256) {
      const now = new Date();
      await fs.utimes(file(reference.sha256), now, now).catch(() => {});
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    // 大小或内容不符（残缺或被改动）：删除后重新下载，绝不使用。
    await fs.rm(file(reference.sha256), { force: true }).then(changed).catch(() => {});
  }
  async function store(reference, bytes) {
    const target = file(reference.sha256);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temp = target + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
    try { await fs.writeFile(temp, bytes); await fs.rename(temp, target); changed(); }
    finally { await fs.rm(temp, { force: true }).catch(() => {}); }
  }
  function consume(entry, download, signal) {
    return new Promise((resolve, reject) => {
      const consumer = { download, signal };
      const detach = () => { signal?.removeEventListener('abort', abort); entry.consumers.delete(consumer); };
      const abort = () => {
        detach();
        if (!entry.consumers.size && !entry.settled) {
          // 最后一位使用者退出才取消共享请求；等真实下载/落盘收尾后再让任务退出，供更新屏障核对。
          if (inflight.get(entry.reference.sha256) === entry) inflight.delete(entry.reference.sha256);
          entry.controller.abort();
          entry.promise.then(() => reject(stopped()), () => reject(stopped()));
        } else reject(stopped());
      };
      entry.consumers.add(consumer);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      entry.promise.then(bytes => { detach(); if (!signal?.aborted) resolve(bytes); }, error => { detach(); if (!signal?.aborted) reject(error); });
    });
  }
  // download 接受共享请求的 signal，不借用最先加入的任务的取消控制器。
  // 每位使用者独立等待/停止；download 仍须按网站下发的大小、MIME 与 SHA256 核对。
  async function read(reference, download, { signal } = {}) {
    checkSignal(signal);
    if (!reference || !SHA.test(reference.sha256 || '') || !Number.isSafeInteger(reference.size) || reference.size < 1 || !settings.enabled) return limit(() => download(signal), signal);
    const release = hold(reference.sha256);
    try {
      let entry = inflight.get(reference.sha256);
      if (entry && entry.reference.size !== reference.size) throw Object.assign(Error('reference_invalid'), { reason: 'reference_invalid' });
      if (!entry) {
        entry = { reference, controller: new AbortController(), consumers: new Set(), settled: false };
        inflight.set(reference.sha256, entry);
        entry.promise = Promise.resolve().then(async () => {
          const sharedSignal = entry.controller.signal;
          checkSignal(sharedSignal);
          const local = await readLocal(reference, sharedSignal);
          checkSignal(sharedSignal);
          if (local) return local;
          const bytes = await limit(() => {
            // 排队期间首位任务可能已退出，开始下载时选择仍在等待的原任务接口。
            const consumer = [...entry.consumers].find(value => !value.signal?.aborted);
            if (!consumer) throw stopped();
            return consumer.download(sharedSignal);
          }, sharedSignal);
          checkSignal(sharedSignal);
          if (bytes.length !== reference.size || sha256(bytes) !== reference.sha256) throw Object.assign(Error('reference_invalid'), { reason: 'reference_invalid' });
          // 缓存写入失败只影响下次复用，不影响本次任务。
          await store(reference, bytes).then(() => prune()).catch(() => {});
          return bytes;
        }).finally(() => { entry.settled = true; if (inflight.get(reference.sha256) === entry) inflight.delete(reference.sha256); });
      }
      return await consume(entry, download, signal);
    } finally { release(); }
  }
  async function clear() {
    const list = await entries();
    for (const item of list) if (!inUse.has(item.sha) && !inflight.has(item.sha)) await fs.rm(file(item.sha), { force: true }).catch(() => {});
    changed();
    return state();
  }
  async function state() {
    const list = settings.enabled ? await entries().catch(() => []) : [];
    return { enabled: settings.enabled, reuseUploads: settings.reuseUploads, directory: settings.directory, defaultDirectory, maxBytes: settings.maxBytes, usedBytes: list.reduce((sum, item) => sum + item.size, 0), files: list.length };
  }
  return { load, configure, read, clear, state, prune, get settings() { return { ...settings }; } };
}

module.exports = { createReferenceCache, DEFAULT_MAX_BYTES, MIN_MAX_BYTES, MAX_MAX_BYTES, DEFAULT_DOWNLOADS };

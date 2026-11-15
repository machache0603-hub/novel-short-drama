'use strict';
// Browser plugin unavailable. Drive the real isolated Electron window, preload
// and the real main-process reference cache handlers in a temporary profile.
// Network and external opens are blocked; no connection, generation or upload.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require(require.resolve('playwright', { paths: [path.resolve(__dirname, '../../../services/doubao-host')] }));

async function main() {
  const root = path.resolve(__dirname, '../../..');
  const argument = process.argv.indexOf('--electron');
  const executablePath = argument >= 0 ? process.argv[argument + 1] : require('electron');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mojian-helper-cache-ui-'));
  const profile = path.join(directory, 'isolated-profile'), chosen = path.join(directory, 'chosen-disk');
  const version = JSON.parse(await fs.readFile(path.join(root, 'clients/desktop-canvas-helper/package.json'), 'utf8')).version;
  const errors = [], checks = [];
  let application;
  console.log(JSON.stringify({ artifacts: directory, profileIsTemporary: true }));
  try {
    application = await _electron.launch({ executablePath, args: [path.join(root, 'clients/desktop-canvas-helper'), '--data-dir=' + profile], timeout: 30000 });
    const window = await application.firstWindow();
    window.on('pageerror', error => errors.push(error.name));
    window.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 120)); });
    await window.waitForFunction(expected => document.getElementById('version').textContent === expected, 'v' + version);
    await application.evaluate(({ app, session, shell, dialog }, input) => {
      if (app.getPath('userData') !== input.profile) throw Error('temporary_profile_required');
      const f = globalThis.__cacheFixture = { blockedNetwork: 0, dialogs: 0 };
      for (const target of [session.defaultSession, session.fromPartition('persist:canvas-protocol-v1')]) target.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, callback) => { f.blockedNetwork++; callback({ cancel: true }); });
      globalThis.fetch = async () => { f.blockedNetwork++; throw Error('isolated_network_blocked'); };
      shell.openPath = shell.openExternal = async () => { throw Error('isolated_external_open_blocked'); };
      dialog.showOpenDialog = async () => { f.dialogs++; return { canceled: false, filePaths: [input.chosen] }; };
    }, { profile, chosen });
    const settings = async () => JSON.parse(await fs.readFile(path.join(profile, 'reference-cache-settings.json'), 'utf8'));
    const toast = async pattern => { try { await window.waitForFunction(source => new RegExp(source).test(document.getElementById('cache-feedback').textContent), pattern.source, { timeout: 8000 }); } catch (error) { throw Error('expected ' + pattern + ' got ' + JSON.stringify(await window.locator('#cache-feedback').textContent()) + ' toast ' + JSON.stringify(await window.locator('#action-toast').textContent())); } };

    await window.waitForFunction(() => !document.getElementById('reference-cache-panel').hidden && document.getElementById('cache-directory').textContent.includes('reference-cache-v1'));
    assert.match(await window.locator('#cache-directory').textContent(), /（默认）$/);
    assert.equal(await window.locator('#cache-enabled').isChecked(), true);
    assert.equal(await window.locator('#cache-reuse').isChecked(), false, 'reuse is off until the user enables it');
    assert.match(await window.locator('#cache-usage').textContent(), /0\.0 MB \/ 2\.00 GB · 0 个文件/);
    checks.push('panel shows default location, enabled cache, reuse off, empty usage');

    await window.locator('#cache-reuse').check(); await toast(/已开启同会话复用/);
    assert.equal((await settings()).reuseUploads, true);
    await window.locator('#cache-reuse').uncheck(); await toast(/已关闭同会话复用/);
    assert.equal((await settings()).reuseUploads, false);
    checks.push('reuse toggle persists through the real main process');

    await window.locator('#cache-limit').fill('0'); await window.locator('#cache-limit-apply').click(); await toast(/1～200/);
    assert.equal(await window.locator('#cache-feedback').getAttribute('data-tone'), 'error');
    await window.locator('#cache-limit').fill('5'); await window.locator('#cache-limit-apply').click(); await toast(/5\.00 GB/);
    assert.equal((await settings()).maxBytes, 5 * 1024 ** 3);
    checks.push('invalid limit is rejected with a closed message; valid limit saved');

    await window.locator('#cache-choose').click(); await toast(/chosen-disk/);
    assert.equal(await application.evaluate(() => globalThis.__cacheFixture.dialogs), 1);
    assert.equal((await settings()).directory, path.join(chosen, 'MojianReferenceCache'));
    assert.equal((await fs.stat(path.join(chosen, 'MojianReferenceCache'))).isDirectory(), true);
    assert.doesNotMatch(await window.locator('#cache-directory').textContent(), /（默认）/);
    // A cached file appears in usage after a refresh of the panel.
    const sha = 'a'.repeat(64);
    await fs.mkdir(path.join(chosen, 'MojianReferenceCache', 'aa'), { recursive: true });
    await fs.writeFile(path.join(chosen, 'MojianReferenceCache', 'aa', sha + '.bin'), Buffer.alloc(1024 * 1024));
    await window.locator('#cache-limit-apply').click(); await toast(/5\.00 GB/);
    await window.waitForFunction(() => /1\.0 MB \/ 5\.00 GB · 1 个文件/.test(document.getElementById('cache-usage').textContent));
    await window.locator('#cache-clear').click(); await toast(/已清空缓存/);
    await window.waitForFunction(() => /0\.0 MB .* 0 个文件/.test(document.getElementById('cache-usage').textContent));
    await window.locator('#cache-default').click(); await toast(/已恢复默认缓存位置/);
    assert.equal((await settings()).directory, '');
    checks.push('choose location via system dialog, usage, clear and restore default');

    await window.locator('#cache-enabled').uncheck(); await toast(/已关闭缓存/);
    assert.equal(await window.locator('#cache-clear').isDisabled(), true);
    assert.equal(await window.locator('#cache-reuse').isDisabled(), false);
    assert.equal(await window.locator('#cache-usage').textContent(), '已关闭');
    await window.locator('#cache-enabled').check(); await toast(/已启用/);
    checks.push('disabling locks dependent controls; re-enabling restores them');

    for (const [width, height] of [[1040, 850], [760, 900], [440, 900]]) {
      await window.setViewportSize({ width, height });
      const overflow = await window.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      assert.equal(overflow, false, 'no horizontal overflow at ' + width);
      await window.locator('#reference-cache-panel').scrollIntoViewIfNeeded();
      await window.locator('#reference-cache-panel').screenshot({ path: path.join(directory, `cache-panel-${width}.png`), animations: 'disabled' });
      // Nothing from another panel may sit on top of the cache panel's own controls.
      const covered = await window.evaluate(() => [...document.querySelectorAll('#reference-cache-panel dd, #reference-cache-panel button, #reference-cache-panel input')].filter(node => {
        const box = node.getBoundingClientRect(); if (!box.width || !box.height) return false;
        const top = document.elementFromPoint(box.left + Math.min(4, box.width / 2), box.top + box.height / 2);
        return top && !node.contains(top) && !top.closest('#action-toast') && !(node.tagName === 'INPUT' && top.closest('label')?.contains(node));
      }).map(node => node.id || node.tagName));
      assert.deepEqual(covered, [], 'controls covered at ' + width);
      // No other section may overlap the cache panel (two panels in one grid cell rendered on top of each other before).
      const overlapping = await window.evaluate(() => { const own = document.getElementById('reference-cache-panel').getBoundingClientRect();
        return [...document.querySelectorAll('section')].filter(node => node.id !== 'reference-cache-panel' && !node.hidden && !node.closest('#reference-cache-panel')).filter(node => { const box = node.getBoundingClientRect(); return box.width && box.left < own.right - 1 && box.right > own.left + 1 && box.top < own.bottom - 1 && box.bottom > own.top + 1; }).map(node => node.className || node.id); });
      assert.deepEqual(overlapping, [], 'sections overlap at ' + width);
    }
    checks.push('1040/760/440 layouts without horizontal overflow, screenshots saved');
    assert.deepEqual(errors, []);
    const fixture = await application.evaluate(() => globalThis.__cacheFixture);
    console.log(JSON.stringify({ ok: true, checks, fixture, realGeneration: false, artifacts: directory }, null, 2));
  } finally { await application?.close().catch(() => {}); }
}
main().catch(error => { console.error(error); process.exit(1); });

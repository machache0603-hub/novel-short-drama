'use strict';
// Browser plugin unavailable. Exercise the real isolated Electron window,
// preload and IPC; replace only main-process actions inside a temporary profile.
// No real connection, generation, session window or installer is used.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require(require.resolve('playwright', { paths: [path.resolve(__dirname, '../../../services/doubao-host')] }));

async function main() {
  const root = path.resolve(__dirname, '../../..');
  const argument = process.argv.indexOf('--electron');
  const executablePath = argument >= 0 ? process.argv[argument + 1] : require('electron');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mojian-helper-feedback-ui-'));
  const profile = path.join(directory, 'isolated-profile');
  const version = JSON.parse(await fs.readFile(path.join(root, 'clients/desktop-canvas-helper/package.json'), 'utf8')).version;
  const errors = [], checks = [], layouts = [];
  let application, window, installed = false;
  const note = text => checks.push(text);
  console.log(JSON.stringify({ artifacts: directory, profileIsTemporary: true }));
  try {
    application = await _electron.launch({ executablePath, args: [path.join(root, 'clients/desktop-canvas-helper'), '--data-dir=' + profile], timeout: 30000 });
    window = await application.firstWindow();
    window.on('pageerror', error => errors.push(error.name));
    await window.waitForFunction(expected => document.getElementById('version').textContent === expected, 'v' + version);
    assert.equal(await window.title(), '画布协议辅助程序');
    assert.equal(await window.evaluate(() => typeof require), 'undefined');

    await application.evaluate(async ({ app, BrowserWindow, ipcMain, session, shell }, input) => {
      const ui = BrowserWindow.getAllWindows().find(value => value.webContents.getURL().endsWith('/ui/index.html'));
      if (!ui || app.getPath('userData') !== input.profile || app.getPath('sessionData') !== input.profile) throw Error('temporary_profile_required');
      const expectedUrl = ui.webContents.getURL();
      const send = ui.webContents.send.bind(ui.webContents);
      const f = globalThis.__feedbackUIFixture = {
        plans: {}, waiting: new Map(), calls: [], heartbeats: 0, blockedNetwork: 0, blockedExternal: 0, mockInstallLaunches: 0,
        view: { version: input.version, connected: true, enabled: false, baseUrl: 'https://fixture.invalid', name: '隔离界面验收',
          message: '已连接。等待网页画布的新任务。', activeCount: 2, automaticProfiles: true,
          profilePool: { capacity: 3, profileCount: 2, activeProfileCount: 2, retiredCount: 0 },
          chromeConnectionCode: '隔离验收已屏蔽：这里没有真实连接信息', chromePools: { connections: [{ fixture: true }], activeCount: 0 },
          update: { phase: 'idle', message: '点击检查是否有新版本，不会自动下载或安装。' } }
      };
      for (const target of [session.defaultSession, session.fromPartition('persist:canvas-protocol-v1')]) {
        target.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => { f.blockedNetwork++; callback({ cancel: true }); });
      }
      globalThis.fetch = async () => { f.blockedNetwork++; throw Error('isolated_network_blocked'); };
      shell.openPath = async () => { f.blockedExternal++; throw Error('isolated_external_open_blocked'); };
      shell.openExternal = async () => { f.blockedExternal++; throw Error('isolated_external_open_blocked'); };
      // A real background state tick can never put the ephemeral broker packet
      // back into screenshots. All screenshot fields come from this fake view.
      ui.webContents.send = (channel, ...args) => channel === 'canvas-helper:state' ? send(channel, f.view) : send(channel, ...args);
      f.publish = (patch = {}) => { f.view = { ...f.view, ...patch }; f.heartbeats++; send('canvas-helper:state', f.view); };
      f.handle = async (action, value) => {
        f.calls.push({ action, ...(action === 'profile-capacity' ? { capacity: value } : {}) });
        const plan = f.plans[action] || {};
        if (plan.hold !== false) await new Promise(resolve => f.waiting.set(action, resolve));
        if (plan.failure) throw Error(plan.failure);
        if (action === 'pair') {
          if (plan.rejected) return { ok: false, error: { message: '连接信息已失效，请重新创建配对码。' } };
          f.publish({ connected: true }); return { ok: true, state: f.view };
        }
        if (action === 'enabled') { f.publish({ enabled: value === true }); return f.view; }
        if (action === 'open' || action === 'open-original') return plan.opened !== false;
        if (action === 'profile-capacity') {
          if (plan.missingCapacity) return { ...f.view, profilePool: undefined };
          if (plan.unconfirmed) return f.view;
          f.publish({ profilePool: { ...f.view.profilePool, capacity: value } }); return f.view;
        }
        if (action === 'update-install') {
          if (f.view.update.blocked) throw Error('profile_tasks_unsettled');
          f.mockInstallLaunches++;
        }
        const update = plan.update || { phase: 'idle', message: '隔离更新操作已完成。' };
        f.publish({ update }); return update;
      };
      const assertLocal = event => { if (event.sender !== ui.webContents || event.senderFrame?.url !== expectedUrl) throw Error('untrusted_sender'); };
      for (const action of ['pair', 'enabled', 'open', 'open-original', 'profile-capacity', 'update-check', 'update-download', 'update-install', 'update-recheck']) {
        ipcMain.removeHandler('canvas-helper:' + action);
        ipcMain.handle('canvas-helper:' + action, (event, value) => { assertLocal(event); return f.handle(action, value); });
      }
      ipcMain.removeHandler('canvas-helper:state');
      ipcMain.handle('canvas-helper:state', event => { assertLocal(event); return f.view; });
      f.publish();
    }, { profile, version });
    installed = true;
    const count = action => application.evaluate((_electron, value) => globalThis.__feedbackUIFixture.calls.filter(row => row.action === value).length, action);
    const configure = (action, plan = {}) => application.evaluate((_electron, value) => { globalThis.__feedbackUIFixture.plans[value.action] = value.plan; }, { action, plan });
    const heartbeat = patch => application.evaluate((_electron, value) => { globalThis.__feedbackUIFixture.publish(value || {}); }, patch);
    const release = action => application.evaluate((_electron, value) => {
      const f = globalThis.__feedbackUIFixture, resolve = f.waiting.get(value);
      if (!resolve) throw Error('missing_held_action');
      f.waiting.delete(value); resolve();
    }, action);
    const tone = async (id, expected) => {
      await window.waitForFunction(({ id, expected }) => document.getElementById(id).dataset.tone === expected && document.getElementById(id).textContent.length > 0, { id, expected });
    };
    const settled = id => window.waitForFunction(id => document.getElementById(id).dataset.busy === 'false', id);
    async function start(action, id, feedback, plan = {}) {
      await configure(action, plan);
      const before = await count(action);
      const updateCount = action.startsWith('update-') ? await application.evaluate(() => globalThis.__feedbackUIFixture.calls.filter(row => row.action.startsWith('update-')).length) : 0;
      await window.locator('#' + id).click();
      await window.waitForFunction(id => document.getElementById(id).dataset.busy === 'true', id);
      await tone(feedback, 'pending');
      await window.waitForTimeout(30);
      assert.equal(await count(action), before + 1);
      assert.equal(await window.locator('#' + id).isDisabled(), true);
      assert.equal(await window.locator('#' + id).getAttribute('aria-busy'), 'true');
      await heartbeat({ activeCount: 2 });
      await window.locator('#' + id).evaluate(button => button.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      if (action === 'pair') await window.locator('#pair-form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      await window.waitForTimeout(30);
      assert.equal(await count(action), before + 1, 'heartbeat or repeated click must not issue a second IPC action');
      assert.equal(await window.locator('#' + id).isDisabled(), true);
      if (action.startsWith('update-')) {
        for (const other of ['check-update', 'download-update', 'install-update', 'recheck-update']) {
          assert.equal(await window.locator('#' + other).isDisabled(), true, 'all update controls share one lock');
          await window.locator('#' + other).evaluate(button => button.dispatchEvent(new Event('click', { bubbles: true })));
        }
        assert.equal(await count(action), before + 1);
        assert.equal(await application.evaluate(() => globalThis.__feedbackUIFixture.calls.filter(row => row.action.startsWith('update-')).length), updateCount + 1, 'other update controls must not issue an IPC action while the group is locked');
      }
    }
    async function finish(action, id, feedback, expectedTone) {
      await release(action); await settled(id); await tone(feedback, expectedTone);
    }
    async function layout(width, height) {
      await window.setViewportSize({ width, height });
      await window.evaluate(() => scrollTo(0, 0));
      const dimensions = await window.evaluate(() => ({ width: innerWidth, height: innerHeight, contentHeight: document.documentElement.scrollHeight,
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        columns: getComputedStyle(document.querySelector('.workspace-grid')).gridTemplateColumns.split(' ').length,
        panels: [...document.querySelectorAll('section')].filter(node => !node.hidden).length }));
      assert.equal(dimensions.overflow, false); assert.equal(dimensions.columns, width > 760 ? 2 : 1); assert.equal(dimensions.panels, 5);
      assert.equal(await window.locator('#pair-form').isVisible(), true);
      await window.screenshot({ path: path.join(directory, `layout-${width}x${height}.png`), fullPage: false, animations: 'disabled' });
      await window.screenshot({ path: path.join(directory, `layout-${width}-full.png`), fullPage: true, animations: 'disabled' });
      layouts.push(dimensions);
    }

    await window.waitForFunction(() => document.getElementById('profile-applied').textContent === '3 份执行配置');
    assert.equal(await window.locator('#summary-active').innerText(), '2');
    assert.equal(await window.locator('#summary-capacity').innerText(), '2 / 3');
    for (const id of ['pair-status','toggle-feedback','open-feedback','original-feedback','profile-feedback','copy-feedback','update-feedback','action-toast']) {
      assert.equal(await window.locator('#' + id).getAttribute('role'), 'status');
      assert.equal(await window.locator('#' + id).getAttribute('aria-live'), 'polite');
    }
    await layout(1040, 850);
    console.log(JSON.stringify({ firstDesktopScreenshot: path.join(directory, 'layout-1040x850.png') }));
    note('1040px real Electron keeps all five panels, visible pairing, actual fixture summaries and accessible action feedback in two columns');

    await window.locator('#base-url').fill('https://fixture.invalid');
    await window.locator('#code').fill('隔离配对码已屏蔽');
    await start('pair', 'pair', 'pair-status');
    for (const id of ['base-url', 'name', 'code']) assert.equal(await window.locator('#' + id).isDisabled(), true);
    await finish('pair', 'pair', 'pair-status', 'success');
    assert.match(await window.locator('#pair-status').innerText(), /连接成功/);
    assert.equal(await window.locator('#code').inputValue(), '');
    note('pairing visibly waits, disables form inputs, survives a heartbeat and duplicate submit, then confirms success');
    await window.locator('#code').fill('隔离配对码已屏蔽');
    await start('pair', 'pair', 'pair-status', { rejected: true });
    await release('pair'); await settled('pair');
    assert.equal(await window.locator('#pair-error').isVisible(), true);
    assert.match(await window.locator('#pair-error').innerText(), /重新创建配对码/);
    assert.notEqual(await window.locator('#code').inputValue(), '');
    await start('pair', 'pair', 'pair-status', { failure: 'fixture_private_detail' });
    await finish('pair', 'pair', 'pair-status', 'error');
    assert.doesNotMatch(await window.locator('#pair-status').innerText(), /fixture_private_detail/);
    await window.locator('#code').fill('');
    note('rejected and thrown pairing failures are distinct visible safe feedback and preserve the user input');

    await start('enabled', 'toggle', 'toggle-feedback');
    await finish('enabled', 'toggle', 'toggle-feedback', 'success');
    assert.equal(await window.locator('#badge').innerText(), '正在领取');
    await start('enabled', 'toggle', 'toggle-feedback', { failure: 'fixture_private_detail' });
    await finish('enabled', 'toggle', 'toggle-feedback', 'error');
    assert.equal(await window.locator('#badge').innerText(), '正在领取');
    note('claim toggle confirms the returned state and keeps the previous state on failure without duplicate writes');

    await start('open', 'open', 'open-feedback');
    await window.waitForFunction(() => document.getElementById('open-feedback').textContent.includes('仍在处理'), undefined, { timeout: 12000 });
    assert.equal(await window.locator('#open').isDisabled(), true);
    await heartbeat(); assert.equal(await window.locator('#open').isDisabled(), true);
    await finish('open', 'open', 'open-feedback', 'success');
    await start('open', 'open', 'open-feedback', { opened: false });
    await finish('open', 'open', 'open-feedback', 'info');
    assert.match(await window.locator('#open-feedback').innerText(), /暂无可查看.*配置/);
    await start('open', 'open', 'open-feedback', { failure: 'fixture_private_detail' });
    await finish('open', 'open', 'open-feedback', 'error');
    note('open session reports success, no configuration and failure; the real ten-second slow notice never releases its pending lock');

    await start('open-original', 'open-original', 'original-feedback');
    await finish('open-original', 'open-original', 'original-feedback', 'success');
    await start('open-original', 'open-original', 'original-feedback', { opened: false });
    await finish('open-original', 'open-original', 'original-feedback', 'info');
    await start('open-original', 'open-original', 'original-feedback', { failure: 'profile_identity_conflict' });
    await finish('open-original', 'open-original', 'original-feedback', 'error');
    note('original-session open has independent waiting, success, empty and safe failure feedback without opening a real window');

    const capacityBefore = await count('profile-capacity');
    for (const value of ['30', '', '1.5']) {
      await window.locator('#profile-capacity').fill(value);
      assert.equal(await window.locator('#profile-capacity').getAttribute('aria-invalid'), 'true');
      assert.equal(await window.locator('#profile-apply').isDisabled(), true);
      assert.match(await window.locator('#profile-draft-status').innerText(), /1～16.*整数/);
      await window.locator('#profile-apply').evaluate(button => button.click());
      await heartbeat();
      assert.equal(await window.locator('#profile-applied').innerText(), '3 份执行配置');
      assert.equal(await window.locator('#profile-capacity').inputValue(), value);
      assert.equal(await count('profile-capacity'), capacityBefore);
    }
    await window.screenshot({ path: path.join(directory, 'capacity-invalid-current-3.png'), fullPage: true, animations: 'disabled' });
    note('capacity 30, blank and 1.5 never reach IPC, retain the draft through heartbeats and keep actual applied capacity three');
    await window.locator('#profile-capacity').fill('16');
    await start('profile-capacity', 'profile-apply', 'profile-feedback');
    assert.equal(await window.locator('#profile-capacity').isDisabled(), true);
    assert.equal(await window.locator('#profile-applied').innerText(), '3 份执行配置');
    await finish('profile-capacity', 'profile-apply', 'profile-feedback', 'success');
    assert.equal(await window.locator('#profile-applied').innerText(), '16 份执行配置');
    assert.match(await window.locator('#profile-feedback').innerText(), /已保存并生效：16/);
    note('capacity sixteen only becomes applied after the original IPC promise returns the same confirmed capacity');
    await window.locator('#profile-capacity').fill('8');
    await start('profile-capacity', 'profile-apply', 'profile-feedback', { failure: 'profile_storage_unavailable' });
    await finish('profile-capacity', 'profile-apply', 'profile-feedback', 'error');
    assert.equal(await window.locator('#profile-applied').innerText(), '16 份执行配置');
    assert.doesNotMatch(await window.locator('#profile-feedback').innerText(), /已保存并生效/);
    for (const plan of [{ unconfirmed: true }, { missingCapacity: true }]) {
      await heartbeat(); await window.locator('#profile-capacity').fill('12');
      await start('profile-capacity', 'profile-apply', 'profile-feedback', plan);
      await finish('profile-capacity', 'profile-apply', 'profile-feedback', 'error');
      assert.match(await window.locator('#profile-feedback').innerText(), /尚未确认/);
      assert.doesNotMatch(await window.locator('#profile-feedback').innerText(), /已保存并生效/);
    }
    await heartbeat();
    note('storage failure and missing or mismatched capacity acknowledgements never claim an unconfirmed setting was saved');

    await window.evaluate(() => {
      const fixture = window.__feedbackClipboard = { calls: 0, mode: 'success', matching: false };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => {
        fixture.calls++; fixture.matching = value === document.getElementById('chrome-connection-code').value;
        await new Promise(resolve => { fixture.release = resolve; });
        if (fixture.mode === 'failure') throw new DOMException('fixture_copy_denied', 'NotAllowedError');
      } } });
    });
    async function startCopy(mode) {
      const before = await window.evaluate(mode => { const f = window.__feedbackClipboard; f.mode = mode; return f.calls; }, mode);
      await window.locator('#copy-chrome-code').click(); await tone('copy-feedback', 'pending');
      assert.equal(await window.locator('#copy-chrome-code').isDisabled(), true);
      await heartbeat();
      await window.locator('#copy-chrome-code').evaluate(button => button.dispatchEvent(new Event('click', { bubbles: true })));
      assert.equal(await window.evaluate(() => window.__feedbackClipboard.calls), before + 1);
      await window.evaluate(() => window.__feedbackClipboard.release());
      await settled('copy-chrome-code');
    }
    await startCopy('success'); await tone('copy-feedback', 'success');
    assert.equal(await window.locator('#copy-chrome-code').innerText(), '已复制');
    await startCopy('failure'); await tone('copy-feedback', 'error');
    assert.match(await window.locator('#copy-feedback').innerText(), /Ctrl\+C/);
    assert.notEqual(await window.locator('#copy-chrome-code').innerText(), '已复制');
    assert.equal(await window.evaluate(() => { const node = document.getElementById('chrome-connection-code'); return document.activeElement === node && node.selectionStart === 0 && node.selectionEnd === node.value.length; }), true);
    assert.equal(await window.evaluate(() => window.__feedbackClipboard.matching), true);
    await window.locator('.chrome-panel').screenshot({ path: path.join(directory, 'copy-permission-failure.png'), animations: 'disabled' });
    note('copy shows pending and success; permission failure clears the prior copied label, selects the complete fake packet and explains Ctrl+C');

    const available = { phase: 'available', message: '发现隔离新版本，等待手动下载。' };
    const blocked = { phase: 'ready', blocked: true, message: '原任务仍待核对，请先处理已有任务。', blockerCount: 1,
      blockers: [{ runtime: 'electron', connectionName: '隔离 EXE', title: '87', jobId: 'cv_fixture_original', code: 'pending_review' }] };
    const ready = { phase: 'ready', blocked: false, message: '已核对，可以安装更新。' };
    await start('update-check', 'check-update', 'update-feedback', { failure: 'fixture_private_detail' });
    await finish('update-check', 'check-update', 'update-feedback', 'error');
    await start('update-check', 'check-update', 'update-feedback', { update: available });
    await finish('update-check', 'check-update', 'update-feedback', 'success');
    assert.equal(await window.locator('#download-update').isVisible(), true);
    note('manual update check shows pending, failure and success while one shared lock prevents any second update command');
    await start('update-download', 'download-update', 'update-feedback', { failure: 'fixture_private_detail' });
    await finish('update-download', 'download-update', 'update-feedback', 'error');
    assert.equal(await window.locator('#install-update').isVisible(), false);
    await start('update-download', 'download-update', 'update-feedback', { update: blocked });
    await finish('update-download', 'download-update', 'update-feedback', 'info');
    assert.equal(await window.locator('#install-update').isVisible(), true);
    assert.equal(await window.locator('#install-update').isDisabled(), true);
    const installsBefore = await count('update-install');
    await window.locator('#install-update').evaluate(button => button.click());
    assert.equal(await count('update-install'), installsBefore);
    assert.match(await window.locator('#update-blockers').innerText(), /任务「87」/);
    await window.locator('.update-section').screenshot({ path: path.join(directory, 'blocked-install-feedback.png'), animations: 'disabled' });
    note('download failure cannot expose install; a ready but blocked update names its original task and cannot launch installation');
    await start('update-recheck', 'recheck-update', 'update-feedback', { failure: 'fixture_private_detail' });
    await finish('update-recheck', 'recheck-update', 'update-feedback', 'error');
    assert.equal(await window.locator('#install-update').isDisabled(), true);
    await start('update-recheck', 'recheck-update', 'update-feedback', { update: ready });
    await finish('update-recheck', 'recheck-update', 'update-feedback', 'success');
    assert.equal(await window.locator('#install-update').isEnabled(), true);
    assert.equal(await count('update-install'), installsBefore);
    note('original-task recheck exposes pending, failure and confirmed permission without installing automatically');
    await start('update-install', 'install-update', 'update-feedback', { failure: 'fixture_private_detail' });
    await finish('update-install', 'install-update', 'update-feedback', 'error');
    assert.equal(await application.evaluate(() => globalThis.__feedbackUIFixture.mockInstallLaunches), 0);
    await start('update-install', 'install-update', 'update-feedback', { update: { phase: 'installing', message: '已启动隔离安装程序。' } });
    await release('update-install'); await tone('update-feedback', 'success');
    assert.equal(await window.locator('#install-update').isDisabled(), true);
    assert.equal(await application.evaluate(() => globalThis.__feedbackUIFixture.mockInstallLaunches), 1);
    note('installation reports pending, safe failure and explicit mock success; the installing state stays locked with zero real installer launches');

    await heartbeat({ update: blocked });
    await window.reload();
    await window.waitForFunction(() => document.getElementById('profile-applied').textContent === '16 份执行配置');
    await layout(760, 850); await layout(440, 850);
    await window.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await window.evaluate(() => { const node = document.getElementById('open'); node.dataset.busy = 'true'; return getComputedStyle(node, '::before').animationName; }), 'none');
    await window.evaluate(() => { document.getElementById('open').dataset.busy = 'false'; });
    assert.equal(await window.locator('#install-update').isDisabled(), true);
    note('760px and 440px keep one column, all five panels and blocked controls without horizontal overflow; reduced-motion stops the spinner');
    const counters = await application.evaluate(({ BrowserWindow }) => {
      const f = globalThis.__feedbackUIFixture;
      return { calls: f.calls, heartbeats: f.heartbeats, blockedNetwork: f.blockedNetwork, blockedExternal: f.blockedExternal,
        mockInstallLaunches: f.mockInstallLaunches, browserWindows: BrowserWindow.getAllWindows().length, unsettledFixtureActions: f.waiting.size };
    });
    assert.deepEqual(errors, []); assert.equal(counters.blockedNetwork, 0); assert.equal(counters.blockedExternal, 0);
    assert.equal(counters.browserWindows, 1); assert.equal(counters.unsettledFixtureActions, 0);
    assert.doesNotMatch(await window.locator('body').innerText(), /fixture_private_detail|fixture_copy_denied/);
    note('isolated IPC and clipboard fixtures use no real packet, network, generation, session window or installer and leak no exception detail');
    const report = { passed: checks.length, checks, errors, version, layouts, counters, realNetworkRequests: 0,
      realGeneration: false, realSessionWindows: 0, realInstallerLaunches: 0, realClipboardWrites: 0,
      browser: 'real Electron through existing Playwright; Browser plugin unavailable', artifacts: directory };
    await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    if (installed && window && !window.isClosed()) await window.screenshot({ path: path.join(directory, 'failure.png'), fullPage: true }).catch(() => {});
    await fs.writeFile(path.join(directory, 'failure.json'), JSON.stringify({ error: error?.stack || String(error), checks, errors, artifacts: directory }, null, 2));
    throw error;
  } finally { if (application) await application.close(); }
}
main().catch(error => { console.error(error?.stack || String(error)); process.exitCode = 1; });

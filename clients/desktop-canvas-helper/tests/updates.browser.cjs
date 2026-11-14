'use strict';
// Browser plugin is unavailable; use the repository's existing Playwright.
// Real Electron UI/preload/IPC and the real updater controller are exercised
// with an ephemeral signing key, private profile and an in-process transport.
// No production key is changed; no network or installer process is launched.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require(require.resolve('playwright', { paths: [path.resolve(__dirname, '../../../services/doubao-host')] }));

async function main() {
  const root = path.resolve(__dirname, '../../..');
  const electronArg = process.argv.indexOf('--electron');
  const executablePath = electronArg >= 0 ? process.argv[electronArg + 1] : require('electron');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mojian-update-ui-'));
  const profile = path.join(directory, 'isolated-profile');
  const version = JSON.parse(await fs.readFile(path.join(root, 'clients/desktop-canvas-helper/package.json'), 'utf8')).version;
  const parts = version.split('.').map(Number); parts[2]++;
  const latestVersion = parts.join('.');
  const errors = [], checks = [];
  let application;
  try {
    application = await _electron.launch({ executablePath, args: [path.join(root, 'clients/desktop-canvas-helper'), '--data-dir=' + profile], timeout: 30000 });
    const window = await application.firstWindow();
    window.on('pageerror', error => errors.push(error.name));
    await window.locator('#version').waitFor();
    await window.waitForFunction(expected => document.getElementById('version').textContent === expected, 'v' + version);
    assert.equal(await window.title(), '画布协议辅助程序');
    assert.equal(await window.evaluate(() => typeof require), 'undefined');
    assert.equal(await window.locator('#download-update').isVisible(), false);
    assert.equal(await window.locator('#install-update').isVisible(), false);
    checks.push('original app displays the package version and idle manual update controls in its sandboxed renderer');

    await application.evaluate(async ({ app, BrowserWindow, ipcMain, session }, input) => {
      const builtins = name => process.getBuiltinModule(name);
      const load = builtins('module').createRequire(input.module);
      const { createUpdater, UPDATE_FEED } = load(input.module);
      const crypto = builtins('crypto');
      const keys = crypto.generateKeyPairSync('ed25519');
      const bytes = Buffer.concat([Buffer.from('MZ isolated installer fixture; never executed\n'), Buffer.alloc(32768, 42)]);
      const ui = BrowserWindow.getAllWindows().find(value => value.webContents.getURL().endsWith('/ui/index.html'));
      if (!ui || app.getPath('userData') !== input.profile || app.getPath('sessionData') !== input.profile) throw Error('isolated_ui_required');
      const expectedUrl = ui.webContents.getURL();
      const fixture = globalThis.__updateUIFixture = { mode:'current',checkHold:true,downloadHold:true,blocker:{code:'pending_review',blockerCount:2,blockers:[{code:'pending_review',jobId:'cv_original',attempt:1,title:'87',runtime:'electron',connectionName:'本机 EXE'},{code:'pending_review',jobId:'cv_chrome',attempt:1,title:'88',runtime:'chrome',connectionName:'个人 Chrome'}]},calls:[],launches:[],blockedNetwork:0,blockers:0,version:input.version,latestVersion:input.latestVersion };
      for (const target of [session.defaultSession, session.fromPartition('persist:canvas-protocol-v1')]) target.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => { fixture.blockedNetwork++; callback({ cancel: true }); });
      globalThis.fetch = async () => { fixture.blockedNetwork++; throw Error('real_network_blocked'); };
      const original = await ui.webContents.executeJavaScript('window.canvasHelper.state()');
      fixture.view = { ...original, connected: true, enabled: true };
      fixture.publish = update => { fixture.view = { ...fixture.view, update }; ui.webContents.send('canvas-helper:state', fixture.view); };
      const packet = () => {
        const version = fixture.mode === 'current' ? fixture.version : fixture.latestVersion;
        const value = { schemaVersion: 1, version, platform: 'win32-x64', url: 'https://aivideo.qiongzt.com/clients/updates/MojianCanvasHelper-Setup-' + version + '.exe', bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), publishedAt: '2026-11-12T07:00:00.000Z' };
        const payload = Buffer.from(JSON.stringify(value));
        return JSON.stringify({ payload: payload.toString('base64'), signature: crypto.sign(null, payload, keys.privateKey).toString('base64') });
      };
      fixture.reset = () => {
        fixture.controller = createUpdater({ currentVersion: fixture.version, publicKey: keys.publicKey, cacheDirectory: input.cache,
          fetch: async (url, options) => {
            if (options.credentials !== 'omit' || options.redirect !== 'error' || options.headers.Authorization || options.headers.Cookie) throw Error('update_credentials_not_isolated');
            fixture.calls.push({ kind: url === UPDATE_FEED ? 'manifest' : 'installer', method: options.method });
            if (fixture.mode === 'transport_error') throw Error('https://private.invalid/?token=must-not-leak; Cookie=private');
            if (url === UPDATE_FEED) {
              if (fixture.checkHold) await new Promise(resolve => { fixture.releaseCheck = () => { fixture.checkHold = false; resolve(); }; });
              return new Response(fixture.mode === 'invalid_manifest' ? 'private invalid signed body must-not-leak' : packet());
            }
            const expected = 'https://aivideo.qiongzt.com/clients/updates/MojianCanvasHelper-Setup-' + fixture.latestVersion + '.exe';
            if (url !== expected) throw Error('unexpected_update_url');
            const half = Math.floor(bytes.length / 2);
            return new Response(new ReadableStream({ start(controller) {
              controller.enqueue(bytes.subarray(0, half));
              const finish = () => { controller.enqueue(bytes.subarray(half)); controller.close(); };
              if (fixture.downloadHold) fixture.releaseDownload = () => { fixture.downloadHold = false; finish(); };
              else finish();
            } }), { headers: { 'content-length': String(bytes.length) } });
          },
          getInstallBlocker: async () => { fixture.blockers++; fixture.view.enabled = false; fixture.view.message = '已暂停领取，正在核对原任务。'; return fixture.blocker; },
          preserveTasks: async () => {
            fixture.preservations=(fixture.preservations||0)+1;
            if(fixture.preservationFails)throw Error('private original path');
            return{verify:async()=>{fixture.preservationVerifications=(fixture.preservationVerifications||0)+1;}};
          },
          onState: update => fixture.publish(update),
          launchInstaller: async (file, version) => { fixture.launches.push({ version, insidePrivateCache: builtins('path').dirname(file) === input.cache }); },
        });
        fixture.publish(fixture.controller.state);
      };
      const assertLocal = event => { if (event.sender !== ui.webContents || event.senderFrame?.url !== expectedUrl) throw Error('untrusted_sender'); };
      for (const action of ['check', 'download', 'install', 'recheck']) {
        ipcMain.removeHandler('canvas-helper:update-' + action);
        ipcMain.handle('canvas-helper:update-' + action, event => { assertLocal(event); return fixture.controller[action](); });
      }
      ipcMain.removeHandler('canvas-helper:state');
      ipcMain.handle('canvas-helper:state', event => { assertLocal(event); return fixture.view; });
      fixture.reset();
    }, { module: path.join(root, 'clients/desktop-canvas-helper/app/updater.cjs'), profile, cache: path.join(directory, 'private-update-cache'), version, latestVersion });

    await window.locator('#check-update').click();
    await window.waitForFunction(() => document.getElementById('check-update').textContent === '正在检查…');
    assert.equal(await window.locator('#check-update').isDisabled(), true);
    assert.equal(await application.evaluate(() => globalThis.__updateUIFixture.calls.length), 1);
    await application.evaluate(() => globalThis.__updateUIFixture.releaseCheck());
    await window.waitForFunction(() => document.getElementById('update-message').textContent.includes('最新版本'));
    assert.equal(await window.locator('#download-update').isVisible(), false);
    checks.push('manual check visibly waits, coalesces controls and reports the current version without a download');

    await application.evaluate(() => { globalThis.__updateUIFixture.mode = 'available'; });
    await window.locator('#check-update').click();
    await window.locator('#download-update').waitFor({ state: 'visible' });
    assert.ok((await window.locator('#update-message').innerText()).includes(latestVersion));
    assert.equal(await application.evaluate(() => globalThis.__updateUIFixture.calls.filter(x => x.kind === 'installer').length), 0);
    await window.screenshot({ path: path.join(directory, 'update-available.png'), fullPage: true });
    checks.push('a verified newer release exposes a separate download action and does not start it automatically');

    await window.locator('#download-update').click();
    await window.waitForFunction(() => !document.getElementById('update-progress').hidden && document.getElementById('update-progress').value > 0);
    assert.equal(await window.locator('#check-update').isDisabled(), true);
    assert.equal(await window.locator('#download-update').isDisabled(), true);
    assert.equal(await window.locator('#install-update').isVisible(), false);
    await window.screenshot({ path: path.join(directory, 'update-progress.png'), fullPage: true });
    await application.evaluate(() => globalThis.__updateUIFixture.releaseDownload());
    await window.locator('#install-update').waitFor({ state: 'visible' });
    assert.equal(await window.locator('#update-progress').isVisible(), false);
    checks.push('streamed download progress is visible and installation appears only after full byte and signature-bound hash validation');

    await window.locator('#install-update').click();
    await window.waitForFunction(() => document.getElementById('update-message').textContent.includes('原任务仍待核对'));
    assert.equal(await window.locator('#install-update').isVisible(), true);
    assert.equal(await window.locator('#badge').innerText(), '已暂停领取');
    assert.equal(await window.locator('#install-update').isDisabled(),true);
    assert.match(await window.locator('#update-blockers').innerText(),/DB3.*任务「87」/);
    assert.match(await window.locator('#update-blockers').innerText(),/DB4.*任务「88」/);
    assert.equal(await application.evaluate(() => globalThis.__updateUIFixture.launches.length), 0);
    await window.locator('#recheck-update').click();await window.waitForFunction(()=>document.getElementById('recheck-update').offsetParent!==null);
    assert.equal(await application.evaluate(()=>globalThis.__updateUIFixture.launches.length),0);
    await window.screenshot({ path: path.join(directory, 'update-blocked-original-task.png'), fullPage: true });
    await window.locator('.update-section').screenshot({path:path.join(directory,'update-panel-desktop.png')});
    checks.push('an original task awaiting review blocks installation, retains the ready update and leaves new claims paused');
    checks.push('DB3 and DB4 original tasks are named separately; recheck reads while admission stays paused and never launches the installer');
    await window.setViewportSize({width:440,height:900});await window.locator('#recheck-update').scrollIntoViewIfNeeded();
    assert.equal(await window.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await window.screenshot({path:path.join(directory,'update-blocked-narrow.png'),fullPage:true});await window.locator('.update-section').screenshot({path:path.join(directory,'update-panel-narrow.png')});await window.setViewportSize({width:760,height:850});
    checks.push('blocked task list, disabled installation and explicit recheck remain readable at 440px');

    await application.evaluate(() => { globalThis.__updateUIFixture.blocker = {code:'preserved_tasks',preservation:{signature:'a'.repeat(64)}}; });
    await window.locator('#recheck-update').click();await window.waitForFunction(()=>document.getElementById('update-message').textContent.includes('可以安装更新'));
    assert.equal(await window.locator('#install-update').isEnabled(),true);
    assert.equal(await window.locator('#update-blockers').isVisible(),false);
    assert.equal(await application.evaluate(()=>globalThis.__updateUIFixture.launches.length),0);
    assert.equal(await application.evaluate(()=>globalThis.__updateUIFixture.preservations||0),0,'read-only recheck must not create a backup or launch');
    await window.locator('.update-section').screenshot({path:path.join(directory,'update-retained-ready-desktop.png')});
    await window.setViewportSize({width:440,height:900});await window.locator('#install-update').scrollIntoViewIfNeeded();
    assert.equal(await window.locator('#install-update').isEnabled(),true);assert.equal(await window.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await window.locator('.update-section').screenshot({path:path.join(directory,'update-retained-ready-narrow.png')});await window.setViewportSize({width:760,height:850});
    checks.push('stopped uploads and dormant connections allow a manual install with a preservation notice; desktop and 440px controls are enabled without clearing records');
    await window.locator('#install-update').click();
    await window.waitForFunction(() => document.getElementById('update-message').textContent.includes('已启动安装程序'));
    await window.evaluate(() => window.canvasHelper.installUpdate());
    const launches = await application.evaluate(() => globalThis.__updateUIFixture.launches);
    assert.deepEqual(launches, [{ version: latestVersion, insidePrivateCache: true }]);
    assert.equal(await application.evaluate(()=>globalThis.__updateUIFixture.preservations),1);
    assert.equal(await application.evaluate(()=>globalThis.__updateUIFixture.preservationVerifications),1);
    assert.equal(await window.locator('#check-update').isDisabled(), true);
    checks.push('explicit unblocked installation invokes only the private mock launcher exactly once and blocks repeated actions');

    await application.evaluate(()=>{const f=globalThis.__updateUIFixture;f.reset();f.preservationFails=true;});
    await window.locator('#check-update').click();await window.locator('#download-update').click();await window.locator('#install-update').click();
    await window.waitForFunction(()=>document.getElementById('update-message').textContent.includes('暂时无法读取本机任务状态'));
    assert.equal(await application.evaluate(()=>globalThis.__updateUIFixture.launches.length),1);assert.equal(await window.locator('#install-update').isVisible(),false);
    assert.equal((await window.locator('body').innerText()).includes('private original path'),false);
    checks.push('failed preservation keeps installation stopped and shows a safe retry message instead of silently discarding old tasks');

    await application.evaluate(() => { const f = globalThis.__updateUIFixture; f.mode = 'transport_error'; f.reset(); });
    await window.locator('#check-update').click();
    await window.waitForFunction(() => document.getElementById('update-message').textContent.includes('检查更新失败'));
    assert.equal(await window.locator('#check-update').isDisabled(), false);
    assert.ok(!await window.locator('body').innerText().then(value => value.includes('must-not-leak') || value.includes('private.invalid')));
    assert.equal(await window.locator('#install-update').isVisible(), false);
    await application.evaluate(() => { globalThis.__updateUIFixture.mode = 'invalid_manifest'; });
    await window.locator('#check-update').click();
    await window.waitForFunction(() => document.getElementById('update-message').textContent.includes('更新信息未通过校验'));
    assert.equal(await window.locator('#download-update').isVisible(), false);
    assert.equal(await window.locator('#install-update').isVisible(), false);
    checks.push('transport and invalid-signature errors show safe diagnostics without leaking raw bodies, paths or credential text');

    await window.setViewportSize({ width: 440, height: 900 });
    assert.equal(await window.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await window.locator('#check-update').scrollIntoViewIfNeeded();
    assert.equal(await window.locator('#check-update').isVisible(), true);
    await window.screenshot({ path: path.join(directory, 'update-narrow.png'), fullPage: true });
    checks.push('the update section remains readable and actionable at a 440px viewport');
    const counters = await application.evaluate(() => { const f = globalThis.__updateUIFixture; return { manifestRequests: f.calls.filter(x => x.kind === 'manifest').length, installerFixtureRequests: f.calls.filter(x => x.kind === 'installer').length, mockInstallLaunches: f.launches.length, installBarriers: f.blockers, blockedNetwork: f.blockedNetwork }; });
    assert.deepEqual(errors, []); assert.equal(counters.blockedNetwork, 0);
    const report = { passed: checks.length, checks, errors, currentVersion: version, latestVersion, realNetworkRequests: 0, realInstallerLaunches: 0, realGeneration: false, productionKeyChanged: false, profile, counters, browser: 'Electron via existing Playwright; Browser plugin unavailable', artifacts: directory };
    await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { if (application) await application.close(); }
}
main().catch(error => { console.error(error?.stack || String(error)); process.exitCode = 1; });

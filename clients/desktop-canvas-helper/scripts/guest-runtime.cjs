'use strict';
// Dedicated verification process. Never imports the helper's normal connection,
// any previous browser profile, or any account credentials.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createReceiver } = require('./guest-receiver.cjs');

const directoryArg = process.argv.find(value => value.startsWith('--guest-directory='));
const modeArg = process.argv.find(value => value.startsWith('--guest-mode='));
if (!directoryArg || !modeArg) throw Error('guest_verification_arguments_invalid');
const directory = path.resolve(directoryArg.slice('--guest-directory='.length));
const marker = JSON.parse(fs.readFileSync(path.join(directory, 'verification.json'), 'utf8'));
if (marker.tool !== 'mojian-guest-verification-v1') throw Error('guest_verification_directory_invalid');
const mode = modeArg.slice('--guest-mode='.length);
if (!['inspect', 'generate', 'restore', 'inspect-media'].includes(mode)) throw Error('guest_verification_mode_invalid');
const runtimeState = stage => fs.writeFileSync(path.join(directory, 'runtime-state.json'), JSON.stringify({ stage, mode, pid: process.pid }), { mode: 0o600 });
runtimeState('initializing');
app.setName('MojianGuestVerification');
app.setPath('userData', path.join(directory, 'profile'));
app.setPath('sessionData', path.join(directory, 'profile'));

const writes = new Set(['/creativity/canvas_workspace/doc/create', '/creativity/canvas_workspace/doc/actions', '/creativity/canvas_workspace/tool/exec']);
globalThis.__guestVerification = { mode, directory, nextWritePath: '', blockedWrites: 0, allowedWrites: 0, blockedNetworkRequests: 0 };
let window;
app.whenReady().then(async () => {
  runtimeState('app_ready');
  const isolated = session.fromPartition('persist:guest-verification-v1');
  Object.assign(globalThis.__guestVerification, createReceiver({ directory, session: isolated, BrowserWindow }));
  isolated.webRequest.onBeforeRequest({ urls: mode === 'inspect-media' ? ['http://*/*', 'https://*/*'] : ['https://www.doubao.com/*', 'https://doubao.com/*'] }, (details, callback) => {
    if (mode === 'inspect-media') { globalThis.__guestVerification.blockedNetworkRequests++; return callback({ cancel: true }); }
    const endpoint = new URL(details.url).pathname;
    const knownWrite = writes.has(endpoint);
    // The default inspection mode blocks workspace mutations even if a future
    // website bootstrap were to attempt one. It never clicks a website control.
    const otherGeneration = /\/(?:completion|completions|generate|generation|message\/send|chat\/send)(?:\/|$)/i.test(endpoint);
    if (knownWrite || otherGeneration) {
      if (mode === 'generate' && knownWrite && globalThis.__guestVerification.nextWritePath === endpoint) {
        globalThis.__guestVerification.nextWritePath = '';
        globalThis.__guestVerification.allowedWrites++;
        return callback({});
      }
      globalThis.__guestVerification.blockedWrites++;
      return callback({ cancel: true });
    }
    callback({});
  });
  window = new BrowserWindow({ width: 1200, height: 820, show: false, webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
  runtimeState('window_created');
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, value) => {
    let target; try { target = new URL(value); } catch { event.preventDefault(); return; }
    if (target.protocol !== 'https:' || !(target.hostname === 'doubao.com' || target.hostname.endsWith('.doubao.com'))) event.preventDefault();
  });
  await window.loadURL('about:blank');
  runtimeState('blank_loaded');
}).catch(() => { runtimeState('start_failed'); console.error('guest_runtime_start_failed'); app.exit(1); });
app.on('window-all-closed', () => app.quit());

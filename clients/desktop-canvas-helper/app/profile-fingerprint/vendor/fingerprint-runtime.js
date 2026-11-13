const states = new WeakMap();
const { applyAdvancedEmulation } = require('./fingerprint-advanced');
const { surfaceInjectionSource } = require('./fingerprint-surfaces');
const { applyMemoryOverride } = require('./fingerprint-memory');

// Apply native emulation before a child context can execute its first script.
async function configureFingerprintRuntime(contents, userAgent, fingerprint) {
  const debuggerApi = contents.debugger;
  let state = states.get(contents);
  if (!state) {
    const baseline = await debuggerApi.sendCommand('Runtime.evaluate', {
      expression: 'navigator.hardwareConcurrency', returnByValue: true
    });
    state = { baselineCores: baseline.result.value, sessions: new Set(), frames: new Set(), surfaceScripts: new Map(), frameScripts: new Map(), memoryWorkers: new Set() };
    states.set(contents, state);
    state.onMessage = async (_event, method, params) => {
      if (method === 'Target.detachedFromTarget') {
        state.sessions.delete(params.sessionId);
        state.frames.delete(params.sessionId);
        state.surfaceScripts.delete(params.sessionId);
        state.frameScripts.delete(params.sessionId);
        state.memoryWorkers.delete(params.sessionId);
        return;
      }
      if (method !== 'Target.attachedToTarget') return;
      const id = params.sessionId;
      try {
        if (!String(params.targetInfo.url || '').startsWith('chrome-extension:')) {
          state.sessions.add(id);
          if (params.targetInfo.type === 'iframe') state.frames.add(id);
          try { await applyToChild(id); }
          finally {
            // Even an unsupported preference must not strand nested targets.
            await debuggerApi.sendCommand('Target.setAutoAttach', {
              autoAttach: true, waitForDebuggerOnStart: true, flatten: true
            }, id);
          }
        }
      } catch (error) {
        console.warn('Could not configure fingerprint child context:', error.message);
      } finally {
        await debuggerApi.sendCommand('Runtime.runIfWaitingForDebugger', {}, id).catch(() => {
          console.warn('Could not resume fingerprint child context');
        });
      }
    };
    debuggerApi.on('message', state.onMessage);
    debuggerApi.once('detach', () => {
      debuggerApi.removeListener('message', state.onMessage);
      states.delete(contents);
    });
  }
  state.userAgent = userAgent;
  state.cores = fingerprint.hardwareConcurrency || state.baselineCores;
  state.memory = fingerprint.deviceMemory;
  state.fingerprint = fingerprint;

  async function applyToChild(id) {
    await debuggerApi.sendCommand('Emulation.setUserAgentOverride', state.userAgent, id);
    await debuggerApi.sendCommand('Emulation.setHardwareConcurrencyOverride', {
      hardwareConcurrency: state.cores
    }, id);
    const frame = state.frames.has(id);
    const memorySource = `(${applyMemoryOverride.toString()})(${JSON.stringify(state.memory) ?? 'null'})`;
    // Workers already have an execution context at attachment; newborn OOPIFs do not.
    if (!frame && (state.memory != null || state.memoryWorkers.has(id))) {
      await debuggerApi.sendCommand('Runtime.evaluate', { expression: memorySource }, id);
      if (state.memory == null) state.memoryWorkers.delete(id);
      else state.memoryWorkers.add(id);
    }
    if (state.fingerprint.locale) await debuggerApi.sendCommand('Emulation.setLocaleOverride', {
      locale: state.fingerprint.locale === 'system' ? '' : state.fingerprint.locale.replace('-', '_')
    }, id);
    if (state.fingerprint.timezone) await debuggerApi.sendCommand('Emulation.setTimezoneOverride', {
      timezoneId: state.fingerprint.timezone === 'system' ? '' : state.fingerprint.timezone
    }, id);
    if (frame) await applyAdvancedEmulation(debuggerApi, state.fingerprint, id);
    const surface = state.fingerprint;
    const needsSurface = surface.canvasMode === 'noise' || surface.audioMode === 'noise' ||
      ['protect', 'generic'].includes(surface.fontMode) || surface.webglMode === 'block' || surface.webgpuMode === 'block';
    if (frame) {
      if (state.memory != null || needsSurface || state.frameScripts.has(id)) {
        const source = memorySource + ';\n' + surfaceInjectionSource(surface);
        await debuggerApi.sendCommand('Page.enable', {}, id);
        const previous = state.frameScripts.get(id);
        if (previous) await debuggerApi.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: previous }, id).catch(() => {});
        const added = await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source, runImmediately: true }, id);
        state.frameScripts.set(id, added.identifier);
      }
    } else if (needsSurface || state.surfaceScripts.has(id)) {
      const source = surfaceInjectionSource(surface);
      await debuggerApi.sendCommand('Runtime.evaluate', { expression: source }, id);
      // Remember installed Worker hooks so switching modes can update their configuration.
      state.surfaceScripts.set(id, 'worker');
    }
  }
  await applyAdvancedEmulation(debuggerApi, fingerprint);
  await debuggerApi.sendCommand('Emulation.setHardwareConcurrencyOverride', {
    hardwareConcurrency: state.cores
  });
  await Promise.all([...state.sessions].map(id => applyToChild(id).catch(error => {
    console.warn('Could not update fingerprint child context:', error.message);
  })));
  await debuggerApi.sendCommand('Target.setAutoAttach', {
    autoAttach: true, waitForDebuggerOnStart: true, flatten: true
  });
}

module.exports = { configureFingerprintRuntime };

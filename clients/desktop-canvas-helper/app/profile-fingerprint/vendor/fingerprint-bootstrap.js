'use strict';
const { applyMemoryOverride } = require('./fingerprint-memory');

function fingerprintInjectionSource(resolved, blockWebRTC = true, stored = resolved) {
  const configuration = JSON.stringify({
    deviceMemory: resolved.deviceMemory,
    screen: resolved.screen,
    webglVendor: resolved.webglVendor,
    webglRenderer: resolved.webglRenderer,
    speechVoice: resolved.speechVoiceProfile,
    touchPoints: resolved.touchPoints,
    blockWebRTC
  });
  return `(() => {
    const config = ${configuration};
    const define = (target, property, value) => {
      if (value === null || value === undefined || value === '') return;
      try { Object.defineProperty(target, property, { configurable: true, get: () => value }); } catch {}
    };
    const navigatorPrototype = Object.getPrototypeOf(navigator);
    (${applyMemoryOverride.toString()})(config.deviceMemory);
    // Disabling CDP touch emulation restores hardware; explicitly hiding a
    // physical touch screen still requires this zero-only compatibility getter.
    if (config.touchPoints === 0) define(navigatorPrototype, 'maxTouchPoints', 0);
    if (config.speechVoice && typeof globalThis.SpeechSynthesisUtterance === 'function') {
      const NativeUtterance = globalThis.SpeechSynthesisUtterance;
      const PreferredUtterance = function(text) {
        const utterance = new NativeUtterance(text);
        if (!utterance.lang) utterance.lang = config.speechVoice.lang;
        try {
          const voices = globalThis.speechSynthesis?.getVoices?.() || [];
          const preferred = voices.find((voice) => config.speechVoice.names.includes(voice.name))
            || voices.find((voice) => String(voice.lang).toLowerCase() === config.speechVoice.lang.toLowerCase());
          if (preferred && !utterance.voice) utterance.voice = preferred;
        } catch {}
        return utterance;
      };
      PreferredUtterance.prototype = NativeUtterance.prototype;
      try {
        Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
          configurable: true,
          value: PreferredUtterance
        });
      } catch {}
    }
    if (config.blockWebRTC) {
      const blockedError = () => new DOMException('WebRTC 已被浏览器策略拦截', 'NotAllowedError');
      class BlockedRTCPeerConnection {
        constructor() { throw blockedError(); }
      }
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
        try {
          Object.defineProperty(globalThis, name, {
            configurable: false,
            enumerable: false,
            writable: false,
            value: BlockedRTCPeerConnection
          });
        } catch {
          try { globalThis[name] = BlockedRTCPeerConnection; } catch {}
        }
      }
      const rejectMedia = () => Promise.reject(blockedError());
      try {
        const mediaDevices = navigator.mediaDevices;
        for (const name of ['getUserMedia', 'getDisplayMedia']) {
          if (mediaDevices && name in mediaDevices) {
            Object.defineProperty(mediaDevices, name, { configurable: false, value: rejectMedia });
          }
        }
        if (mediaDevices && 'enumerateDevices' in mediaDevices) {
          Object.defineProperty(mediaDevices, 'enumerateDevices', {
            configurable: false,
            value: () => Promise.resolve([])
          });
        }
      } catch {}
      for (const name of ['getUserMedia', 'webkitGetUserMedia', 'mozGetUserMedia']) {
        try {
          Object.defineProperty(navigator, name, {
            configurable: false,
            value: (_constraints, _success, failure) => {
              const error = blockedError();
              if (typeof failure === 'function') queueMicrotask(() => failure(error));
              return undefined;
            }
          });
        } catch {}
      }
    }
    if (config.screen) {
      const screenPrototype = Object.getPrototypeOf(screen);
      define(screenPrototype, 'width', config.screen.width);
      define(screenPrototype, 'height', config.screen.height);
      define(screenPrototype, 'availWidth', config.screen.availWidth ?? config.screen.width);
      define(screenPrototype, 'availHeight', config.screen.availHeight ?? Math.max(0, config.screen.height - 40));
      define(window, 'devicePixelRatio', config.screen.deviceScaleFactor);
    }
    if (config.webglVendor && config.webglRenderer) {
      const patchedPrototypes = new WeakSet();
      const patchWebGL = (prototype) => {
        if (!prototype || patchedPrototypes.has(prototype)) return;
        const original = prototype.getParameter;
        if (typeof original !== 'function') return;
        patchedPrototypes.add(prototype);
        // Proxy preserves the native function descriptor and reports a native
        // function through Function#toString while only changing GPU metadata.
        const wrapped = new Proxy(original, {
          apply(target, receiver, args) {
            if (args[0] === 37445) return config.webglVendor;
            if (args[0] === 37446) return config.webglRenderer;
            return Reflect.apply(target, receiver, args);
          }
        });
        try {
          Object.defineProperty(prototype, 'getParameter', {
            configurable: true,
            enumerable: false,
            writable: true,
            value: wrapped
          });
        } catch {}
      };
      patchWebGL(globalThis.WebGLRenderingContext?.prototype);
      patchWebGL(globalThis.WebGL2RenderingContext?.prototype);
    }
  })();`;
}

module.exports = { fingerprintInjectionSource };

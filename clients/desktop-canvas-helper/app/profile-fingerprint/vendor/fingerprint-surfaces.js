'use strict';

function seedHash(seed) {
  let hash = 2166136261;
  for (const char of String(seed)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function noisePixels(data, width, seed, x = 0, y = 0, canvasWidth = width) {
  if (!(data instanceof Uint8ClampedArray)) return data;
  const hash = seedHash(seed);
  for (let offset = 0; offset < data.length; offset += 4) {
    if (!data[offset + 3]) continue;
    const pixel = (y + Math.floor(offset / 4 / width)) * canvasWidth + x + (offset / 4 % width);
    if ((pixel + hash) % 17 !== 0) continue;
    const mixed = Math.imul(hash ^ pixel, 2654435761);
    const bits = (mixed ^ mixed >>> 16) >>> 0;
    for (let channel = 0; channel < 3; channel++) data[offset + channel] = (data[offset + channel] & 254) | (bits >>> channel & 1);
  }
  return data;
}

function noiseSamples(data, seed, channel = 0, start = 0) {
  if (!(data instanceof Float32Array)) return data;
  const words = new Uint32Array(data.buffer, data.byteOffset, data.length), hash = seedHash(seed);
  for (let index = 0; index < data.length; index++) {
    const absolute = start + index;
    if (absolute % 97 !== 0 || !Number.isFinite(data[index]) || data[index] === 0) continue;
    const mixed = Math.imul(hash ^ absolute ^ channel, 2654435761);
    words[index] = (words[index] & 0xfffffff8) | ((mixed ^ mixed >>> 16) & 7);
  }
  return data;
}

function dataHash(data) {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function expectedSurfaceHashes(fingerprint, seed) {
  const pixels = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([24, 48, 96, 255], i);
  const samples = new Float32Array(1024).fill(0.25);
  if (fingerprint.canvasMode === 'noise') noisePixels(pixels, 64, seed);
  if (fingerprint.audioMode === 'noise') noiseSamples(samples, seed);
  return { canvasHash: dataHash(pixels), audioHash: dataHash(samples) };
}

// Runs in the page/Worker. Hooks affect classic 8-bit readback and float audio
// samples; they do not replace Chromium's rendering engine or graphics driver.
function installSurfaceProtection(config, helpers) {
  const key = Symbol.for('qianhuan.fingerprint.surfaces');
  if (globalThis[key]) { globalThis[key].config = config; return; }
  const active = () => config.canvasMode === 'noise' || config.audioMode === 'noise' || config.fontMode !== 'real' || config.webglMode === 'block' || config.webgpuMode === 'block';
  if (!active()) return;
  const state = { config };
  Object.defineProperty(globalThis, key, { value: state, configurable: true });
  const mode = () => state.config;
  const wrap = (target, property, handler) => {
    const descriptor = target && Object.getOwnPropertyDescriptor(target, property);
    if (!descriptor || typeof descriptor.value !== 'function') return;
    Object.defineProperty(target, property, { ...descriptor, value: new Proxy(descriptor.value, { apply: handler }) });
  };
  const genericFont = font => String(font).replace(/(\d+(?:\.\d+)?(?:px|pt|em|rem|%)(?:\/[^\s]+)?\s+).+$/i, '$1sans-serif');
  const fontsAllowed = font => {
    const family = String(font).match(/\d+(?:\.\d+)?(?:px|pt|em|rem|%)(?:\/[^\s]+)?\s+(.+)$/i)?.[1]?.trim().toLowerCase();
    return ['serif', 'sans-serif', 'monospace', 'system-ui'].includes(family);
  };
  const canvasTypes = [globalThis.HTMLCanvasElement, globalThis.OffscreenCanvas].filter(Boolean);
  const contextTypes = [globalThis.CanvasRenderingContext2D, globalThis.OffscreenCanvasRenderingContext2D].filter(Boolean);
  const originals = new Map(contextTypes.map(Type => [Type.prototype, Type.prototype.getImageData]));
  for (const Type of contextTypes) {
    wrap(Type.prototype, 'getImageData', (target, receiver, args) => {
      const image = Reflect.apply(target, receiver, args);
      if (mode().canvasMode === 'noise') {
        let x = Math.trunc(Number(args[0])), y = Math.trunc(Number(args[1]));
        if (Number(args[2]) < 0) x += Number(args[2]);
        if (Number(args[3]) < 0) y += Number(args[3]);
        helpers.noisePixels(image.data, image.width, mode().surfaceSeed, x, y, receiver.canvas.width);
      }
      return image;
    });
    for (const method of ['measureText', 'fillText', 'strokeText']) wrap(Type.prototype, method, (target, receiver, args) => {
      if (mode().fontMode !== 'generic') return Reflect.apply(target, receiver, args);
      const font = receiver.font;
      try { receiver.font = genericFont(font); return Reflect.apply(target, receiver, args); }
      finally { receiver.font = font; }
    });
  }
  const cloneCanvas = canvas => {
    // ponytail: copy-based export protection is capped at 16M pixels to avoid
    // doubling huge bitmap memory; engine-level readback is the upgrade path.
    if (!canvas.width || !canvas.height || canvas.width * canvas.height > 16777216) return null;
    const copy = canvas.ownerDocument ? canvas.ownerDocument.createElement('canvas') : new OffscreenCanvas(canvas.width, canvas.height);
    copy.width = canvas.width; copy.height = canvas.height;
    const context = copy.getContext('2d'); context.drawImage(canvas, 0, 0);
    const nativeRead = originals.get(Object.getPrototypeOf(context));
    if (!nativeRead) return null;
    const image = Reflect.apply(nativeRead, context, [0, 0, copy.width, copy.height]);
    helpers.noisePixels(image.data, image.width, mode().surfaceSeed);
    context.putImageData(image, 0, 0);
    return copy;
  };
  for (const Type of canvasTypes) {
    const widthGetter = Object.getOwnPropertyDescriptor(Type.prototype, 'width')?.get;
    wrap(Type.prototype, 'getContext', (target, receiver, args) => {
      if (mode().webglMode === 'block' && args.length) {
        const type = String(args[0]);
        if (['webgl', 'webgl2', 'experimental-webgl'].includes(type)) {
          if (widthGetter) Reflect.apply(widthGetter, receiver, []);
          return null;
        }
      }
      return Reflect.apply(target, receiver, args);
    });
    for (const method of ['toDataURL', 'toBlob', 'convertToBlob']) wrap(Type.prototype, method, (target, receiver, args) => {
      if (mode().canvasMode !== 'noise') return Reflect.apply(target, receiver, args);
      if (widthGetter) Reflect.apply(widthGetter, receiver, []);
      const copy = cloneCanvas(receiver);
      return Reflect.apply(target, copy || receiver, args);
    });
  }
  wrap(globalThis.AudioBuffer?.prototype, 'getChannelData', (target, receiver, args) => {
    const samples = Reflect.apply(target, receiver, args);
    if (mode().audioMode === 'noise') helpers.noiseSamples(samples, mode().surfaceSeed, Number(args[0]) || 0);
    return samples;
  });
  wrap(globalThis.AudioBuffer?.prototype, 'copyFromChannel', (target, receiver, args) => {
    const result = Reflect.apply(target, receiver, args);
    if (mode().audioMode === 'noise') {
      const start = Math.max(0, Number(args[2]) || 0), count = Math.min(args[0].length, Math.max(0, receiver.length - start));
      helpers.noiseSamples(args[0].subarray(0, count), mode().surfaceSeed, Number(args[1]) || 0, start);
    }
    return result;
  });
  for (const method of ['getFloatFrequencyData', 'getFloatTimeDomainData']) wrap(globalThis.AnalyserNode?.prototype, method, (target, receiver, args) => {
    const result = Reflect.apply(target, receiver, args);
    if (mode().audioMode === 'noise') {
      const count = method === 'getFloatFrequencyData' ? receiver.frequencyBinCount : receiver.fftSize;
      helpers.noiseSamples(args[0].subarray(0, Math.min(args[0].length, count)), mode().surfaceSeed);
    }
    return result;
  });
  if (typeof globalThis.queryLocalFonts === 'function') wrap(globalThis, 'queryLocalFonts', (target, receiver, args) =>
    mode().fontMode === 'real' ? Reflect.apply(target, receiver, args) : Promise.reject(new DOMException('本地字体访问已关闭', 'NotAllowedError')));
  if (typeof document !== 'undefined' && document.fonts) {
    const prototype = Object.getPrototypeOf(document.fonts);
    wrap(prototype, 'check', (target, receiver, args) => {
      const result = Reflect.apply(target, receiver, args);
      return mode().fontMode === 'generic' && !fontsAllowed(args[0]) ? false : result;
    });
    wrap(prototype, 'load', (target, receiver, args) => {
      const result = Reflect.apply(target, receiver, args);
      return mode().fontMode === 'generic' && !fontsAllowed(args[0]) ? result.then(() => []) : result;
    });
  }
  if (typeof navigator !== 'undefined') {
    const prototype = Object.getPrototypeOf(navigator), gpu = Object.getOwnPropertyDescriptor(prototype, 'gpu');
    if (gpu?.get) Object.defineProperty(prototype, 'gpu', { ...gpu, get() {
      return mode().webgpuMode === 'block' ? undefined : Reflect.apply(gpu.get, this, []);
    } });
  }
}

function surfaceInjectionSource(fingerprint) {
  const config = { canvasMode: fingerprint.canvasMode || 'real', audioMode: fingerprint.audioMode || 'real',
    fontMode: fingerprint.fontMode || 'real', webglMode: fingerprint.webglMode || 'real', webgpuMode: fingerprint.webgpuMode || 'real',
    surfaceSeed: fingerprint.surfaceSeed || '' };
  return `(() => { const seedHash = ${seedHash.toString()}; const noisePixels = ${noisePixels.toString()};
    const noiseSamples = ${noiseSamples.toString()}; (${installSurfaceProtection.toString()})(${JSON.stringify(config)}, { noisePixels, noiseSamples }); })();`;
}

module.exports = { noisePixels, noiseSamples, dataHash, expectedSurfaceHashes, surfaceInjectionSource };

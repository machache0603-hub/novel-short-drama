// Serialized into page and Worker contexts; keep this function self-contained.
function applyMemoryOverride(value) {
  const prototype = Object.getPrototypeOf(navigator);
  const key = Symbol.for('qianhuan.fingerprint.memory');
  try {
    const previous = prototype[key];
    if (previous) {
      if (previous.descriptor) Object.defineProperty(prototype, 'deviceMemory', previous.descriptor);
      else delete prototype.deviceMemory;
      delete prototype[key];
    }
    // Keep the actual native getter when no change is needed.
    if (value == null || navigator.deviceMemory === value) return;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'deviceMemory');
    Object.defineProperty(prototype, key, { configurable: true, value: { descriptor } });
    // Custom values still require a visible compatibility getter until a native API exists.
    Object.defineProperty(prototype, 'deviceMemory', {
      configurable: true, enumerable: descriptor?.enumerable ?? true, get: () => value
    });
  } catch {}
}

module.exports = { applyMemoryOverride };

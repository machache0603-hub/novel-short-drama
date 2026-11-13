'use strict';
const { isIP } = require('node:net');

function normalizeLanguages(value) {
  if (!Array.isArray(value) || value.length > 10) return [];
  try { return Intl.getCanonicalLocales(value.map(item => String(item).trim())).slice(0, 10); }
  catch { return []; }
}

function customScreen(value) {
  if (!value || typeof value !== 'object') return null;
  const { width, height, availWidth, availHeight, deviceScaleFactor } = value;
  if (![width, height, availWidth, availHeight].every(Number.isInteger) ||
      width < 320 || width > 7680 || height < 240 || height > 4320 ||
      availWidth < 1 || availWidth > width || availHeight < 1 || availHeight > height ||
      !Number.isFinite(deviceScaleFactor) || deviceScaleFactor < 0.5 || deviceScaleFactor > 4) return null;
  return { width, height, availWidth, availHeight, deviceScaleFactor };
}

function coordinates(value) {
  if (!value || typeof value !== 'object') return null;
  const { latitude, longitude, accuracy } = value;
  return [latitude, longitude, accuracy].every(Number.isFinite) && Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 && accuracy >= 1 && accuracy <= 100000
    ? { latitude, longitude, accuracy } : null;
}

function normalizeAdvancedFingerprint(value = {}) {
  const choice = (key, values) => values.includes(value[key]) ? value[key] : 'system';
  return {
    languageList: normalizeLanguages(value.languageList),
    customScreen: customScreen(value.customScreen),
    screenScale: [1, 1.25, 1.5, 2, 2.5, 3].includes(value.screenScale) ? value.screenScale : null,
    deviceInfoMode: value.deviceInfoMode === 'custom' ? 'custom' : 'off',
    deviceInfo: {
      name: typeof value.deviceInfo?.name === 'string' ? value.deviceInfo.name.trim().slice(0, 63) : '',
      hostIp: typeof value.deviceInfo?.hostIp === 'string' ? value.deviceInfo.hostIp.trim().slice(0, 45) : '',
      mac: typeof value.deviceInfo?.mac === 'string' ? value.deviceInfo.mac.trim().toUpperCase().replace(/:/g, '-').slice(0, 17) : ''
    },
    portScanProtection: value.portScanProtection === true,
    geolocationMode: choice('geolocationMode', ['system', 'deny', 'custom']),
    geolocation: coordinates(value.geolocation),
    touchPoints: value.touchPoints === null || value.touchPoints === undefined ? null
      : Number.isInteger(value.touchPoints) && value.touchPoints >= 0 && value.touchPoints <= 10 ? value.touchPoints : null,
    colorScheme: choice('colorScheme', ['system', 'light', 'dark']),
    reducedMotion: choice('reducedMotion', ['system', 'reduce', 'no-preference']),
    contrast: choice('contrast', ['system', 'more', 'no-preference']),
    canvasMode: value.canvasMode === 'noise' ? 'noise' : 'real',
    audioMode: value.audioMode === 'noise' ? 'noise' : 'real',
    fontMode: ['protect', 'generic'].includes(value.fontMode) ? value.fontMode : 'real',
    webglMode: value.webglMode === 'block' ? 'block' : 'real',
    webgpuMode: value.webgpuMode === 'block' ? 'block' : 'real'
  };
}

function validateAdvancedFingerprint(value, fingerprint) {
  const errors = [], warnings = [], conflicts = [];
  if (value.screenScale != null && fingerprint.screenScale === null) errors.push('请选择有效的显示缩放比例。');
  if (fingerprint.screenScale != null && fingerprint.screenId === 'real') conflicts.push('自定义缩放与真实屏幕组合不会应用屏幕缩放；需先选择屏幕尺寸或自定义屏幕。');
  if (fingerprint.deviceInfoMode === 'custom') {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(fingerprint.deviceInfo.name)) errors.push('设备名称为 1～63 位字母、数字或连字符，不能以连字符开头或结尾。');
    if (!isIP(fingerprint.deviceInfo.hostIp)) errors.push('Host IP 必须是有效的 IPv4 或 IPv6 地址。');
    if (!/^(?:[0-9A-F]{2}-){5}[0-9A-F]{2}$/.test(fingerprint.deviceInfo.mac)) errors.push('MAC 地址格式为 XX-XX-XX-XX-XX-XX。');
  }
  if (value.languageList != null && (!Array.isArray(value.languageList) ||
      value.languageList.length > 10 || value.languageList.length && !fingerprint.languageList.length)) {
    errors.push('语言列表最多 10 项，使用有效语言代码，例如 zh-CN, zh, en。');
  }
  if (fingerprint.languageList.length && fingerprint.locale !== 'system' && fingerprint.languageList[0] !== fingerprint.locale) {
    conflicts.push('语言列表第一项与浏览器语言不同；保存后使用语言列表第一项作为页面语言。');
  }
  if (value.screenId === 'custom' && !fingerprint.customScreen) errors.push('自定义屏幕尺寸必须有效，可用区域不能超过屏幕，缩放范围为 0.5～4。');
  if (fingerprint.geolocationMode === 'custom' && !fingerprint.geolocation) errors.push('请输入有效经纬度及 1～100000 米的定位精度。');
  if (value.touchPoints != null && fingerprint.touchPoints === null) errors.push('触摸点数必须是 0～10 的整数。');
  if (fingerprint.touchPoints > 0) warnings.push('触摸模拟会影响网页交互；当前仍保持 Windows 桌面身份。');
  if (fingerprint.fontMode === 'generic') warnings.push('通用字体保护覆盖字体查询与 Canvas 文字，不改变页面排版字体。');
  if (fingerprint.webglMode === 'block' || fingerprint.webgpuMode === 'block') warnings.push('关闭图形接口可能影响网页绘图、3D 或 GPU 功能。');
  if (fingerprint.webglMode !== 'block' && fingerprint.webglProfile !== 'real' && fingerprint.webgpuMode !== 'block') warnings.push('WebGL 模板仅修改显卡标识；WebGPU 保留真实显卡能力，请在检测页检查差异。');
  return { errors, conflicts, warnings };
}

async function applyAdvancedEmulation(debuggerApi, fingerprint, sessionId) {
  const features = [['prefers-color-scheme', fingerprint.colorScheme],
    ['prefers-reduced-motion', fingerprint.reducedMotion], ['prefers-contrast', fingerprint.contrast]]
    .filter(([, value]) => value && value !== 'system').map(([name, value]) => ({ name, value }));
  await debuggerApi.sendCommand('Emulation.setEmulatedMedia', { features }, sessionId);
  if (fingerprint.touchPoints != null) {
    await debuggerApi.sendCommand('Emulation.setTouchEmulationEnabled', {
      enabled: fingerprint.touchPoints > 0, ...(fingerprint.touchPoints > 0 ? { maxTouchPoints: fingerprint.touchPoints } : {})
    }, sessionId);
  } else await debuggerApi.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false }, sessionId);
  if (fingerprint.geolocationMode === 'custom' && fingerprint.geolocation) {
    await debuggerApi.sendCommand('Emulation.setGeolocationOverride', fingerprint.geolocation, sessionId);
  } else await debuggerApi.sendCommand('Emulation.clearGeolocationOverride', {}, sessionId);
  // Device metrics describe the top-level viewport. OOPIF targets reject these commands.
  if (sessionId) return;
  if (fingerprint.screen) {
    await debuggerApi.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 0, height: 0, mobile: false, deviceScaleFactor: fingerprint.screen.deviceScaleFactor,
      screenWidth: fingerprint.screen.width, screenHeight: fingerprint.screen.height, dontSetVisibleSize: true
    }, sessionId);
  } else await debuggerApi.sendCommand('Emulation.clearDeviceMetricsOverride', {}, sessionId);
}

module.exports = { normalizeAdvancedFingerprint, validateAdvancedFingerprint, applyAdvancedEmulation };

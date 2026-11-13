const crypto = require('node:crypto');
const { normalizeAdvancedFingerprint, validateAdvancedFingerprint } = require('./fingerprint-advanced');
const { USER_AGENTS, EXTRA_WEBGL_PROFILES, SCREEN_DIMENSIONS, SCREEN_SCALES } = require('./fingerprint-catalog');
const GOOGLE_COMPATIBLE_USER_AGENT = 'google-compatible';
const GOOGLE_COMPATIBLE_VARIANTS = [
  { id: GOOGLE_COMPATIBLE_USER_AGENT, label: 'Google 兼容内核', description: '原生 UA 与 Client Hints，保留应用及 Electron 标识。' },
  { id: 'google-compatible-1', label: 'Google兼容内核1', description: '移除应用标识，保留 Electron 标识和原生 Client Hints。' },
  { id: 'google-compatible-2', label: 'Google兼容内核2', description: '移除 Electron 标识，保留应用标识和原生 Client Hints。' },
  { id: 'google-compatible-3', label: 'Google兼容内核3', description: 'Chrome 格式 UA，保留原生 Client Hints。此组合此前出现过登录失败，仅供对照测试。' }
];
const isGoogleCompatibleUserAgent = value => GOOGLE_COMPATIBLE_VARIANTS.some(item => item.id === value);
function googleCompatibleUserAgent(value, nativeUserAgent) {
  const native = String(nativeUserAgent || '');
  if (value === 'google-compatible-1') return native.replace(/\s+(?:multi-profile-chromium-browser|qianhuan-account-manager)\/\S+/gi, '').trim();
  if (value === 'google-compatible-2') return native.replace(/\s+Electron\/\S+/gi, '').trim();
  if (value === 'google-compatible-3') return cleanUserAgent(native, false);
  return native;
}
function usesCustomBrowserIdentity(fingerprint, resolved, environment = {}) {
  if (isGoogleCompatibleUserAgent(fingerprint?.userAgent)) return false;
  return Boolean(fingerprint?.userAgent) || resolved.userAgent !== String(environment.nativeUserAgent || environment.userAgent || '');
}

const LOCALES = [
  { id: 'system', label: '跟随系统' },
  { id: 'zh-CN', label: '简体中文（中国）' },
  { id: 'zh-HK', label: '繁体中文（香港）' },
  { id: 'zh-TW', label: '繁体中文（台湾）' },
  { id: 'en-US', label: 'English (United States)' },
  { id: 'en-SG', label: 'English (Singapore)' },
  { id: 'en-GB', label: 'English (United Kingdom)' },
  { id: 'ja-JP', label: '日本語' },
  { id: 'ko-KR', label: '한국어 (대한민국)' },
  { id: 'de-DE', label: 'Deutsch (Deutschland)' },
  { id: 'fr-FR', label: 'Français (France)' },
  { id: 'es-ES', label: 'Español (España)' },
  { id: 'es-MX', label: 'Español (México)' },
  { id: 'pt-BR', label: 'Português (Brasil)' },
  { id: 'it-IT', label: 'Italiano (Italia)' },
  { id: 'nl-NL', label: 'Nederlands (Nederland)' },
  { id: 'pl-PL', label: 'Polski (Polska)' },
  { id: 'tr-TR', label: 'Türkçe (Türkiye)' },
  { id: 'ru-RU', label: 'Русский (Россия)' },
  { id: 'uk-UA', label: 'Українська (Україна)' },
  { id: 'ar-SA', label: 'العربية (السعودية)' },
  { id: 'he-IL', label: 'עברית (ישראל)' },
  { id: 'hi-IN', label: 'हिन्दी (भारत)' },
  { id: 'id-ID', label: 'Bahasa Indonesia' },
  { id: 'vi-VN', label: 'Tiếng Việt (Việt Nam)' },
  { id: 'th-TH', label: 'ไทย (ประเทศไทย)' },
  { id: 'ms-MY', label: 'Bahasa Melayu (Malaysia)' },
  { id: 'fil-PH', label: 'Filipino (Pilipinas)' },
  { id: 'sv-SE', label: 'Svenska (Sverige)' }
];

const TIMEZONES = [
  { id: 'system', label: '跟随系统' },
  { id: 'Asia/Shanghai', label: '中国标准时间（上海）' },
  { id: 'Asia/Hong_Kong', label: '香港时间' },
  { id: 'Asia/Taipei', label: '台北时间' },
  { id: 'Asia/Singapore', label: '新加坡时间' },
  { id: 'Asia/Tokyo', label: '日本时间（东京）' },
  { id: 'Europe/London', label: '英国时间（伦敦）' },
  { id: 'America/New_York', label: '美国东部时间（纽约）' },
  { id: 'America/Los_Angeles', label: '美国西部时间（洛杉矶）' },
  { id: 'UTC', label: 'UTC' }
];

const SCREENS = [
  { id: 'real', label: '真实窗口/屏幕', value: null },
  { id: '1366x768', label: '1366 × 768 · 100%', value: { width: 1366, height: 768, deviceScaleFactor: 1 } },
  { id: '1536x864@125', label: '1536 × 864 · 125%', value: { width: 1536, height: 864, deviceScaleFactor: 1.25 } },
  { id: '1920x1080', label: '1920 × 1080 · 100%', value: { width: 1920, height: 1080, deviceScaleFactor: 1 } },
  { id: '1920x1080@125', label: '1920 × 1080 · 125%', value: { width: 1920, height: 1080, deviceScaleFactor: 1.25 } },
  { id: '2560x1440', label: '2560 × 1440 · 100%', value: { width: 2560, height: 1440, deviceScaleFactor: 1 } },
  { id: '2560x1440@125', label: '2560 × 1440 · 125%', value: { width: 2560, height: 1440, deviceScaleFactor: 1.25 } }
];

const WEBGL_PROFILES = [
  { id: 'real', label: '真实 WebGL', vendor: '', renderer: '', discrete: false },
  { id: 'intel', label: 'Intel 集成显卡（通用）', vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: false },
  { id: 'intel-uhd-620', label: 'Intel UHD Graphics 620', vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: false },
  { id: 'intel-uhd-770', label: 'Intel UHD Graphics 770', vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: false },
  { id: 'intel-iris-xe', label: 'Intel Iris Xe Graphics', vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: false },
  { id: 'nvidia', label: 'NVIDIA 独立显卡（通用）', vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true },
  { id: 'nvidia-gtx-1660', label: 'NVIDIA GeForce GTX 1660', vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true },
  { id: 'nvidia-rtx-3060', label: 'NVIDIA GeForce RTX 3060', vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true },
  { id: 'nvidia-rtx-4060', label: 'NVIDIA GeForce RTX 4060', vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true },
  { id: 'nvidia-rtx-4070', label: 'NVIDIA GeForce RTX 4070', vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true },
  { id: 'amd', label: 'AMD 独立显卡（通用）', vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true },
  { id: 'amd-rx-6600', label: 'AMD Radeon RX 6600', vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true },
  { id: 'amd-rx-7600', label: 'AMD Radeon RX 7600', vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 7600 Direct3D11 vs_5_0 ps_5_0, D3D11)', discrete: true }
];
for (const [width, height] of SCREEN_DIMENSIONS) {
  const id = `${width}x${height}`;
  if (!SCREENS.some(screen => screen.id === id)) SCREENS.push({ id, label: `${width} × ${height} · 100%`, value: { width, height, deviceScaleFactor: 1 } });
}
WEBGL_PROFILES.push(...EXTRA_WEBGL_PROFILES);

const SPEECH_VOICES = [
  { id: 'real', label: '真实系统语音', lang: 'system', names: [] },
  { id: 'zh-CN-female', label: '中文普通话 · 女声', lang: 'zh-CN', names: ['Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', 'Microsoft Yaoyao - Chinese (Simplified, PRC)'] },
  { id: 'zh-CN-male', label: '中文普通话 · 男声', lang: 'zh-CN', names: ['Microsoft Yunxi Online (Natural) - Chinese (Mainland)', 'Microsoft Kangkang - Chinese (Simplified, PRC)'] },
  { id: 'zh-HK-female', label: '中文粤语 · 女声', lang: 'zh-HK', names: ['Microsoft HiuMaan Online (Natural) - Chinese (Hong Kong)'] },
  { id: 'en-US-female', label: '英语美国 · 女声', lang: 'en-US', names: ['Microsoft Jenny Online (Natural) - English (United States)', 'Microsoft Zira Desktop - English (United States)'] },
  { id: 'en-US-male', label: '英语美国 · 男声', lang: 'en-US', names: ['Microsoft Guy Online (Natural) - English (United States)', 'Microsoft David Desktop - English (United States)'] },
  { id: 'en-GB-female', label: '英语英国 · 女声', lang: 'en-GB', names: ['Microsoft Sonia Online (Natural) - English (United Kingdom)', 'Microsoft Hazel Desktop - English (Great Britain)'] },
  { id: 'en-GB-male', label: '英语英国 · 男声', lang: 'en-GB', names: ['Microsoft Ryan Online (Natural) - English (United Kingdom)', 'Microsoft George Desktop - English (Great Britain)'] },
  { id: 'ja-JP-female', label: '日语 · 女声', lang: 'ja-JP', names: ['Microsoft Nanami Online (Natural) - Japanese (Japan)', 'Microsoft Haruka Desktop - Japanese (Japan)'] },
  { id: 'ko-KR-female', label: '韩语 · 女声', lang: 'ko-KR', names: ['Microsoft SunHi Online (Natural) - Korean (Korea)', 'Microsoft Heami Desktop - Korean'] }
];

const PRESETS = [
  { id: 'real', label: '真实系统', description: '移除应用名称与 Electron 标识，其余跟随本机环境' },
  { id: 'windows-desktop-cn', label: 'Windows 中文桌面', description: '1920×1080、8 核、8 GB、Intel 显卡' },
  { id: 'windows-laptop-cn', label: 'Windows 中文笔记本', description: '1366×768、4 核、8 GB、Intel 显卡' },
  { id: 'windows-desktop-en', label: 'Windows 英文桌面', description: '1920×1080、8 核、8 GB、NVIDIA 显卡' },
  { id: 'windows-laptop-cn-hidpi', label: 'Windows 中文高分辨率笔记本', description: '1536×864、8 核、8 GB、Intel 显卡' },
  { id: 'windows-workstation-cn', label: 'Windows 中文 2K 工作站', description: '2560×1440、12 核、8 GB、NVIDIA 显卡' },
  { id: 'windows-desktop-amd', label: 'Windows AMD 台式机', description: '2560×1440、8 核、8 GB、AMD 显卡' },
  { id: 'windows-hong-kong', label: 'Windows 香港商务机', description: '1920×1080、8 核、8 GB、Intel 显卡' },
  { id: 'windows-singapore', label: 'Windows 新加坡办公机', description: '1920×1080、8 核、8 GB、Intel 显卡' },
  { id: 'windows-japan', label: 'Windows 日本办公机', description: '1920×1080、8 核、8 GB、Intel 显卡' },
  { id: 'windows-us-west', label: 'Windows 美国西部桌面', description: '2560×1440、12 核、8 GB、NVIDIA 显卡' },
  { id: 'windows-uk', label: 'Windows 英国办公机', description: '1920×1080、8 核、8 GB、Intel 显卡' }
];

function presetFingerprint(presetId) {
  const base = {
    ...normalizeAdvancedFingerprint(),
    presetId,
    userAgent: '',
    locale: 'system',
    timezone: 'system',
    screenId: 'real',
    hardwareConcurrency: null,
    deviceMemory: null,
    platform: '',
    webglProfile: 'real',
    speechVoice: 'real'
  };
  if (presetId === 'windows-desktop-cn') return { ...base, locale: 'zh-CN', timezone: 'Asia/Shanghai', screenId: '1920x1080', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'intel', speechVoice: 'zh-CN-female' };
  if (presetId === 'windows-laptop-cn') return { ...base, locale: 'zh-CN', timezone: 'Asia/Shanghai', screenId: '1366x768', hardwareConcurrency: 4, deviceMemory: 8, platform: 'Win32', webglProfile: 'intel-uhd-620', speechVoice: 'zh-CN-male' };
  if (presetId === 'windows-desktop-en') return { ...base, locale: 'en-US', timezone: 'America/New_York', screenId: '1920x1080', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'nvidia-rtx-3060', speechVoice: 'en-US-female' };
  if (presetId === 'windows-laptop-cn-hidpi') return { ...base, locale: 'zh-CN', timezone: 'Asia/Shanghai', screenId: '1536x864@125', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'intel-iris-xe', speechVoice: 'zh-CN-female' };
  if (presetId === 'windows-workstation-cn') return { ...base, locale: 'zh-CN', timezone: 'Asia/Shanghai', screenId: '2560x1440', hardwareConcurrency: 12, deviceMemory: 8, platform: 'Win32', webglProfile: 'nvidia-rtx-4070', speechVoice: 'zh-CN-male' };
  if (presetId === 'windows-desktop-amd') return { ...base, locale: 'zh-CN', timezone: 'Asia/Shanghai', screenId: '2560x1440', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'amd-rx-6600', speechVoice: 'zh-CN-female' };
  if (presetId === 'windows-hong-kong') return { ...base, locale: 'zh-HK', timezone: 'Asia/Hong_Kong', screenId: '1920x1080', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'intel-uhd-770', speechVoice: 'zh-HK-female' };
  if (presetId === 'windows-singapore') return { ...base, locale: 'en-SG', timezone: 'Asia/Singapore', screenId: '1920x1080', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'intel-uhd-770', speechVoice: 'en-US-female' };
  if (presetId === 'windows-japan') return { ...base, locale: 'ja-JP', timezone: 'Asia/Tokyo', screenId: '1920x1080', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'intel-uhd-770', speechVoice: 'ja-JP-female' };
  if (presetId === 'windows-us-west') return { ...base, locale: 'en-US', timezone: 'America/Los_Angeles', screenId: '2560x1440', hardwareConcurrency: 12, deviceMemory: 8, platform: 'Win32', webglProfile: 'nvidia-rtx-4070', speechVoice: 'en-US-male' };
  if (presetId === 'windows-uk') return { ...base, locale: 'en-GB', timezone: 'Europe/London', screenId: '1920x1080', hardwareConcurrency: 8, deviceMemory: 8, platform: 'Win32', webglProfile: 'intel-uhd-770', speechVoice: 'en-GB-female' };
  return { ...base, presetId: 'real' };
}

function allowedId(options, value, fallback) {
  return options.some((option) => option.id === value) ? value : fallback;
}

function allowedNumber(value, allowed) {
  const number = Number(value);
  return allowed.includes(number) ? number : null;
}

function isValidTimezone(value) {
  if (value === 'UTC') return true;
  if (typeof value !== 'string' || value.length < 3 || value.length > 80 || !value.includes('/')) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function normalizeTimezone(value) {
  return value === 'system' || isValidTimezone(value) ? value : 'system';
}

function normalizeFingerprint(value) {
  if (!value || typeof value !== 'object') return presetFingerprint('real');
  const presetId = PRESETS.some((preset) => preset.id === value.presetId) ? value.presetId : 'custom';
  return {
    presetId,
    ...normalizeAdvancedFingerprint(value),
    userAgent: typeof value.userAgent === 'string' ? value.userAgent.trim().slice(0, 500) : '',
    locale: allowedId(LOCALES, value.locale, 'system'),
    timezone: normalizeTimezone(typeof value.timezone === 'string' ? value.timezone.trim() : 'system'),
    screenId: value.screenId === 'custom' ? 'custom' : allowedId(SCREENS, value.screenId, 'real'),
    hardwareConcurrency: allowedNumber(value.hardwareConcurrency, [2, 4, 8, 12, 16, 24, 32, 48, 64]),
    deviceMemory: allowedNumber(value.deviceMemory, [2, 4, 8, 16, 32, 48, 64, 96, 108]),
    platform: value.platform === 'Win32' ? 'Win32' : '',
    webglProfile: allowedId(WEBGL_PROFILES, value.webglProfile, 'real'),
    speechVoice: allowedId(SPEECH_VOICES, value.speechVoice, 'real')
  };
}

function cleanUserAgent(value, reduceVersion = true) {
  return String(value || '')
    .replace(/\s+(?:Electron|multi-profile-chromium-browser|qianhuan-account-manager)\/\S+/gi, '')
    .replace(/(\bChrome\/\d+)\.\d+(?:\.\d+){2}/gi, reduceVersion ? '$1.0.0.0' : '$&')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function chromeMajor(value) {
  const match = String(value || '').match(/(?:Chrome|Chromium)\/(\d+)/i);
  return match ? Number(match[1]) : null;
}

function userAgentMetadata(value) {
  const match = String(value || '').match(/(?:Chrome|Chromium)\/(\d+(?:\.\d+){0,3})/i);
  if (!match) return null;
  const version = match[1];
  const major = version.split('.')[0];
  const windowsVersion = String(value || '').match(/Windows NT ([\d.]+)/i)?.[1] || '10.0';
  const platformVersion = windowsVersion.split('.').concat(['0', '0']).slice(0, 3).join('.');
  const brands = [
    { brand: 'Not/A)Brand', version: '8' },
    { brand: 'Chromium', version: major }
  ];
  if (/\bChrome\//i.test(value)) brands.push({ brand: 'Google Chrome', version: major });
  return {
    brands,
    fullVersion: version,
    fullVersionList: brands.map((brand) => ({ ...brand, version: brand.brand === 'Not/A)Brand' ? '8.0.0.0' : version })),
    platform: 'Windows',
    platformVersion,
    architecture: 'x86',
    model: '',
    mobile: false,
    bitness: '64',
    wow64: false,
    formFactors: ['Desktop']
  };
}

const LOCALE_TIMEZONE_PAIRS = {
  'zh-CN': new Set(['Asia/Shanghai']),
  'zh-HK': new Set(['Asia/Hong_Kong']),
  'zh-TW': new Set(['Asia/Taipei']),
  'en-US': new Set(['America/New_York', 'America/Los_Angeles']),
  'en-SG': new Set(['Asia/Singapore']),
  'en-GB': new Set(['Europe/London']),
  'ja-JP': new Set(['Asia/Tokyo']),
  'ko-KR': new Set(['Asia/Seoul']),
  'de-DE': new Set(['Europe/Berlin', 'Europe/Zurich']),
  'fr-FR': new Set(['Europe/Paris']),
  'es-ES': new Set(['Europe/Madrid']),
  'es-MX': new Set(['America/Mexico_City']),
  'pt-BR': new Set(['America/Sao_Paulo']),
  'it-IT': new Set(['Europe/Rome']),
  'nl-NL': new Set(['Europe/Amsterdam']),
  'pl-PL': new Set(['Europe/Warsaw']),
  'tr-TR': new Set(['Europe/Istanbul']),
  'ru-RU': new Set(['Europe/Moscow', 'Asia/Yekaterinburg', 'Asia/Novosibirsk']),
  'uk-UA': new Set(['Europe/Kyiv', 'Europe/Kiev']),
  'ar-SA': new Set(['Asia/Riyadh']),
  'he-IL': new Set(['Asia/Jerusalem']),
  'hi-IN': new Set(['Asia/Kolkata']),
  'id-ID': new Set(['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura']),
  'vi-VN': new Set(['Asia/Ho_Chi_Minh']),
  'th-TH': new Set(['Asia/Bangkok']),
  'ms-MY': new Set(['Asia/Kuala_Lumpur']),
  'fil-PH': new Set(['Asia/Manila']),
  'sv-SE': new Set(['Europe/Stockholm'])
};

function validateFingerprint(value, environment = {}) {
  const rawTimezone = typeof value?.timezone === 'string' ? value.timezone.trim() : '';
  const fingerprint = normalizeFingerprint(value);
  const errors = [];
  const conflicts = [];
  const warnings = [];
  const advanced = validateAdvancedFingerprint(value || {}, fingerprint);
  errors.push(...advanced.errors);
  conflicts.push(...(advanced.conflicts || []));
  warnings.push(...advanced.warnings);
  const googleCompatible = isGoogleCompatibleUserAgent(fingerprint.userAgent);
  const customUA = Boolean(fingerprint.userAgent) && !googleCompatible;
  const ua = googleCompatible ? (environment.nativeUserAgent || environment.userAgent || '') : fingerprint.userAgent || environment.userAgent || '';
  const browserMajor = chromeMajor(ua);
  const environmentMajor = chromeMajor(environment.userAgent);
  if (rawTimezone && rawTimezone !== 'system' && !isValidTimezone(rawTimezone)) {
    errors.push('手动时区必须是有效的 IANA 时区，例如 Asia/Shanghai 或 America/Los_Angeles');
  }
  if (customUA && !/(?:Chrome|Chromium)\/\d+/i.test(ua)) {
    errors.push('自定义 User-Agent 必须是 Windows Chromium/Chrome 身份');
  }
  if (customUA && !/Windows NT [\d.]+/i.test(ua)) {
    errors.push('自定义 User-Agent 必须包含 Windows 桌面身份');
  }
  if (customUA && /\b(?:Edg|OPR|Firefox|Version)\//i.test(ua)) {
    errors.push('不支持 Edge、Opera、Firefox 或 Safari User-Agent，请使用 Chromium/Chrome 身份');
  }
  if (browserMajor && environmentMajor && browserMajor !== environmentMajor) {
    warnings.push(`User-Agent 的 Chrome 主版本 ${browserMajor} 与当前 Chromium ${environmentMajor} 不一致；JavaScript/CSS 功能仍属于实际内核，检测网站会报告版本异常。建议选择跟随系统的 User-Agent。`);
  }
  if (/Macintosh|Mac OS X|Linux|Android|iPhone|iPad/i.test(ua)) {
    errors.push('当前程序仅支持 Windows Chromium 桌面身份，不能使用 macOS、Linux 或移动端 User-Agent');
  }
  if (fingerprint.locale !== 'system' && fingerprint.timezone !== 'system') {
    const allowedTimezones = LOCALE_TIMEZONE_PAIRS[fingerprint.locale];
    if (allowedTimezones && !allowedTimezones.has(fingerprint.timezone)) {
      conflicts.push(`${fingerprint.locale} 与 ${fingerprint.timezone} 不是推荐的地区组合`);
    }
  }
  const webgl = WEBGL_PROFILES.find((item) => item.id === fingerprint.webglProfile);
  if (fingerprint.screenId === '1366x768' && webgl?.discrete) {
    warnings.push('1366×768 与独立显卡组合较少见，建议使用 Intel 集成显卡模板');
  }
  if (fingerprint.hardwareConcurrency === 16 && fingerprint.deviceMemory === 2) {
    warnings.push('16 核 CPU 搭配 2 GB 内存较少见，建议改为 8 GB 内存');
  }
  if (fingerprint.screenId.startsWith('2560x1440') && fingerprint.hardwareConcurrency != null && fingerprint.hardwareConcurrency < 8) {
    warnings.push('2K 屏幕搭配低于 8 核 CPU 较少见');
  }
  return { ok: errors.length === 0, errors, conflicts, warnings, requiresConfirmation: conflicts.length > 0, fingerprint };
}

function recommendFingerprint(value, seed = '') {
  const current = normalizeFingerprint(value);
  const candidates = PRESETS.filter((preset) => preset.id !== 'real').map((preset, index) => ({
    preset,
    fingerprint: presetFingerprint(preset.id),
    index
  }));
  let eligible = candidates;
  for (const field of ['locale', 'timezone']) {
    const selected = current[field];
    if (selected === 'system' || selected === 'real' || selected === null || selected === '') continue;
    const matching = eligible.filter((candidate) => candidate.fingerprint[field] === selected);
    if (matching.length) eligible = matching;
  }
  const ranked = eligible
    .map((candidate) => {
      const target = candidate.fingerprint;
      let score = 0;
      for (const [field, weight] of [
        ['locale', 8],
        ['timezone', 8],
        ['webglProfile', 4],
        ['screenId', 5],
        ['hardwareConcurrency', 2],
        ['deviceMemory', 2],
        ['platform', 1]
      ]) {
        const selected = current[field];
        if (selected !== 'system' && selected !== 'real' && selected !== null && selected !== '' && selected === target[field]) score += weight;
      }
      return { ...candidate, score };
    })
    .sort((left, right) => right.score - left.score || left.index - right.index);
  const bestScore = ranked[0]?.score;
  const pool = Number.isFinite(bestScore) ? ranked.filter((candidate) => candidate.score === bestScore) : ranked;
  const digest = crypto.createHash('sha256').update(String(seed)).digest();
  const selected = pool[digest[0] % Math.max(1, pool.length)];
  return selected?.fingerprint || presetFingerprint('windows-desktop-cn');
}

function resolveFingerprint(value, environment = {}) {
  const fingerprint = normalizeFingerprint(value);
  const locale = fingerprint.languageList[0] || (fingerprint.locale === 'system' ? (environment.locale || 'en-US') : fingerprint.locale);
  const timezone = fingerprint.timezone === 'system' ? (environment.timezone || 'UTC') : fingerprint.timezone;
  const selectedScreen = fingerprint.screenId === 'custom' ? fingerprint.customScreen : SCREENS.find((item) => item.id === fingerprint.screenId)?.value || null;
  const screen = selectedScreen ? { ...selectedScreen, ...(fingerprint.screenScale != null ? { deviceScaleFactor: fingerprint.screenScale } : {}) } : null;
  const webgl = WEBGL_PROFILES.find((item) => item.id === fingerprint.webglProfile) || WEBGL_PROFILES[0];
  const speech = SPEECH_VOICES.find((item) => item.id === fingerprint.speechVoice) || SPEECH_VOICES[0];
  const languageBase = locale.split('-')[0];
  return {
    ...fingerprint,
    userAgent: isGoogleCompatibleUserAgent(fingerprint.userAgent) ? googleCompatibleUserAgent(fingerprint.userAgent, environment.nativeUserAgent || environment.userAgent)
      : fingerprint.userAgent ? cleanUserAgent(fingerprint.userAgent, false) : String(environment.userAgent || ''),
    locale,
    languages: fingerprint.languageList.length ? [...fingerprint.languageList] : fingerprint.locale === 'system' && Array.isArray(environment.languages) && environment.languages.length
      ? [...new Set([locale, ...environment.languages.filter((language) => typeof language === 'string' && language)])]
      : [...new Set([locale, languageBase, 'en'])],
    timezone,
    screen,
    platform: fingerprint.platform || environment.platform || 'Win32',
    webglVendor: webgl.vendor,
    webglRenderer: webgl.renderer,
    speechVoiceProfile: speech.id === 'real' ? null : { id: speech.id, lang: speech.lang, names: [...speech.names] }
  };
}

function fingerprintOptions() {
  return {
    presets: PRESETS.map((preset) => ({ ...preset, value: presetFingerprint(preset.id) })),
    userAgents: [...GOOGLE_COMPATIBLE_VARIANTS.map(item => ({ ...item, value: item.id })), ...USER_AGENTS],
    screenScales: SCREEN_SCALES,
    locales: LOCALES,
    timezones: TIMEZONES,
    screens: [...SCREENS.map(({ id, label }) => ({ id, label })), { id: 'custom', label: '自定义屏幕与缩放' }],
    hardwareConcurrency: [null, 2, 4, 8, 12, 16, 24, 32, 48, 64],
    deviceMemory: [null, 2, 4, 8, 16, 32, 48, 64, 96, 108],
    webglProfiles: WEBGL_PROFILES.map(({ id, label }) => ({ id, label })),
    speechVoices: SPEECH_VOICES.map(({ id, label, lang }) => ({ id, label, lang }))
  };
}

module.exports = {
  GOOGLE_COMPATIBLE_USER_AGENT,
  isGoogleCompatibleUserAgent,
  usesCustomBrowserIdentity,
  cleanUserAgent,
  normalizeFingerprint,
  presetFingerprint,
  resolveFingerprint,
  fingerprintOptions,
  validateFingerprint,
  recommendFingerprint,
  userAgentMetadata
};

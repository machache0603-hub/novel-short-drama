// 浏览器本地偏好读写：隐私模式、禁用存储或配额异常时静默回退，界面不依赖它也能正常显示。
export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStored(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // 偏好只影响本机显示，写入失败不打断操作。
  }
}

export function readStoredList(key: string): string[] {
  const raw = readStored(key)
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

// 右侧大纲的自定义标题模板。{x} 代表阿拉伯或中文序号，
// 如“第{x}章”、“第{x}集”；不含 {x} 时按固定的段首标题匹配。

const STORAGE_KEY = 'mojian-workbench-outline-patterns'
const DEFAULT_PATTERNS = ['第{x}章', '第{x}集']

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function patternRegExp(pattern: string): RegExp {
  const parts = pattern.split(/\{x\}/i).map(escapeRegExp)
  // 序号兼容 12 / 12.5、一百零二、廿三，以及上/中/下/终等特殊篇。
  const serial = '(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千万廿卅上中下终]+)'
  return new RegExp(`^${parts.join(serial)}`, 'iu')
}

export function createOutlineMatcher(patterns: string[]): (text: string) => boolean {
  const matchers = patterns.map(patternRegExp)
  return (text) => matchers.some((matcher) => matcher.test(text))
}

export function loadOutlinePatterns(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_PATTERNS
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_PATTERNS
    const patterns = parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean)
    return [...new Set(patterns)]
  } catch {
    return DEFAULT_PATTERNS
  }
}

export function saveOutlinePatterns(patterns: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(patterns))
  } catch {
    // 隐私模式/配额异常时仅保留本次会话内的规则。
  }
}

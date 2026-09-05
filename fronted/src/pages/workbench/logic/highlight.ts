// 字词高亮:人物名/词条(含别名)在正文中按规则着色。
// 实现基于 CSS Custom Highlight API(CSS.highlights + ::highlight 伪元素),
// 只在渲染层上色,完全不改动 contentEditable 的 DOM——不影响光标、撤销栈,
// 也绝不会把高亮标记存进文件内容。调色板固定 12 号,色值定义在
// editorArea / highlightDialog / outline 三个 CSS Module 里,色号与色值需保持同步。

export const HL_PALETTE_SIZE = 12

// 供色板 UI 遍历用的序号表 1..HL_PALETTE_SIZE
export const HL_COLOR_IDS = Array.from({ length: HL_PALETTE_SIZE }, (_, i) => i + 1)

export interface HighlightRule {
  id: string
  name: string // 主词,如「苏鹤鸣」
  aliasText: string // 别名原文,逗号/顿号/分号/换行分隔,如「苏家家主、苏父」
  scopeText: string // 生效范围原文,每行一个相对路径(文件或目录);留空 = 所有文件
  color: number // 调色板序号 1..HL_PALETTE_SIZE
  enabled: boolean
}

const STORAGE_KEY = 'mojian-workbench-highlights'

let ruleIdSeq = 0

export function newHighlightRule(color: number): HighlightRule {
  ruleIdSeq += 1
  return {
    id: `hl${Date.now().toString(36)}${ruleIdSeq.toString(36)}`,
    name: '',
    aliasText: '',
    scopeText: '',
    color,
    enabled: true,
  }
}

export function loadHighlightRules(): HighlightRule[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list.filter(
      (r): r is HighlightRule =>
        r !== null &&
        typeof r === 'object' &&
        typeof r.id === 'string' &&
        typeof r.name === 'string' &&
        typeof r.aliasText === 'string' &&
        typeof r.scopeText === 'string' &&
        typeof r.color === 'number' &&
        typeof r.enabled === 'boolean',
    )
  } catch {
    return []
  }
}

export function saveHighlightRules(rules: HighlightRule[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rules))
  } catch {
    // 忽略(隐私模式等场景写不进去,规则仅本次会话有效)
  }
}

// 主词 + 别名拆成词表,去空去重,长词在前(重叠时优先整词命中「苏鹤鸣」而非「苏鹤」)
export function termsOf(rule: HighlightRule): string[] {
  const parts = [rule.name, ...rule.aliasText.split(/[,,、;;\n]/)]
  const seen = new Set<string>()
  for (const p of parts) {
    const t = p.trim()
    if (t) seen.add(t)
  }
  return [...seen].sort((a, b) => b.length - a.length)
}

// 范围文本拆成路径列表:每行一个,去掉开头的 ./ 或 / 与结尾的 /,与标签页路径同格式
export function scopesOf(rule: HighlightRule): string[] {
  return rule.scopeText
    .split('\n')
    .map((s) => s.trim().replace(/^\.?\//, '').replace(/\/+$/, ''))
    .filter(Boolean)
}

// 规则是否对该文件生效:未填范围 = 全部文件;否则命中「就是该文件」或「在该目录下」
export function ruleAppliesTo(rule: HighlightRule, path: string): boolean {
  const scopes = scopesOf(rule)
  if (scopes.length === 0) return true
  return scopes.some((s) => path === s || path.startsWith(`${s}/`))
}

function highlightName(color: number): string {
  return `mj-hl-${color}`
}

export function clearHighlights() {
  if (typeof CSS === 'undefined' || !CSS.highlights) return
  for (let c = 1; c <= HL_PALETTE_SIZE; c++) CSS.highlights.delete(highlightName(c))
}

// 对编辑器内容重算并注册高亮。每次全量重建:文本一变旧 Range 即失效,重算最稳妥,
// 常规章节体量(几万字 × 几十词)在毫秒级,可跟随输入事件调用。
export function applyHighlights(root: HTMLElement, rules: HighlightRule[], path: string) {
  if (typeof CSS === 'undefined' || !CSS.highlights) return
  clearHighlights()
  const active = rules
    .filter((r) => r.enabled && ruleAppliesTo(r, path))
    .map((r) => ({ color: r.color, terms: termsOf(r) }))
    .filter((r) => r.terms.length > 0)
  if (active.length === 0) return

  const rangesByColor = new Map<number, Range[]>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? ''
    if (!text) continue
    // 先收集本文本节点里的全部命中,再按「起点靠前、同起点长词优先」去重叠
    const matches: { start: number; end: number; color: number }[] = []
    for (const { color, terms } of active) {
      for (const term of terms) {
        for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
          matches.push({ start: i, end: i + term.length, color })
        }
      }
    }
    if (matches.length === 0) continue
    matches.sort((a, b) => a.start - b.start || b.end - a.end)
    let lastEnd = 0
    for (const m of matches) {
      if (m.start < lastEnd) continue
      lastEnd = m.end
      const range = document.createRange()
      range.setStart(node, m.start)
      range.setEnd(node, m.end)
      const list = rangesByColor.get(m.color)
      if (list) list.push(range)
      else rangesByColor.set(m.color, [range])
    }
  }
  for (const [color, ranges] of rangesByColor) {
    CSS.highlights.set(highlightName(color), new Highlight(...ranges))
  }
}

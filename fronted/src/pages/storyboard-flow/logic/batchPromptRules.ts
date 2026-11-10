export type BatchRuleMode = 'manual' | 'infer'
export type BatchBoundary = 'separator' | 'heading'
export interface BatchPromptRule {
  text: string; mode: BatchRuleMode; expression: string; samples: string
  boundary: BatchBoundary; keepHeading: boolean
  ignoreCase: boolean; normalizeWidth: boolean; ignoreMarkdown: boolean
}
export interface BatchPromptSegment { text: string; heading: string; from: number; to: number }
export interface BatchPromptAnalysis {
  prompts: string[]; segments: BatchPromptSegment[]; expression: string
  matches: { line: number; text: string }[]; warnings: string[]; error: string
}
export const MAX_BATCH_TEXT = 2 * 1024 * 1024
export const emptyBatchAnalysis = (error = ''): BatchPromptAnalysis => ({ prompts: [], segments: [], expression: '', matches: [], warnings: [], error })
export function normalizeBatchHeading(line: string, options: Pick<BatchPromptRule, 'normalizeWidth' | 'ignoreMarkdown'>) {
  let value = options.normalizeWidth ? line.normalize('NFKC') : line
  value = value.trim()
  if (options.ignoreMarkdown) value = value.replace(/^#{1,6}\s+/, '').trim()
  return value
}
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ \t]+/g, '\\s+')
const ordinal = '0-9０-９A-Za-zＡ-Ｚａ-ｚ零〇一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟'
function variable(values: string[]) {
  if (values.every(value => /^[0-9０-９]+$/.test(value))) return '[0-9０-９]+'
  if (values.every(value => /^[A-ZＡ-Ｚ]+$/.test(value))) return '[A-ZＡ-Ｚ]+'
  if (values.every(value => /^[A-Za-zＡ-Ｚａ-ｚ]+$/.test(value))) return '[A-Za-zＡ-Ｚａ-ｚ]+'
  if (values.every(value => new RegExp(`^[${ordinal}]+$`, 'u').test(value))) return `[${ordinal}]+`
  return values.some(value => !value) ? '.*?' : '.+?'
}
function commonPart(values: string[]): { expression: string; literal: string } {
  if (values.every(value => value === values[0])) return { expression: escape(values[0]), literal: values[0] }
  // Expand the whole changing number, including common zero padding or a
  // shared last digit, instead of learning only its differing characters.
  for (const characters of ['0-9０-９', '零〇一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟', 'A-Za-zＡ-Ｚａ-ｚ']) {
    const pieces = values.map(value => value.match(new RegExp(`^(.*?)([${characters}]+)([^${characters}]*)$`, 'u')))
    if (pieces.every(piece => piece && piece[1] === pieces[0]?.[1] && piece[3] === pieces[0]?.[3])) {
      return { expression: escape(pieces[0]![1]) + variable(pieces.map(piece => piece![2])) + escape(pieces[0]![3]), literal: pieces[0]![1] + pieces[0]![3] }
    }
  }
  const letters = values.map(value => Array.from(value))
  let left = 0, right = 0
  while (letters.every(value => value[left] !== undefined && value[left] === letters[0][left])) left++
  while (letters.every(value => value.length - right > left && value.at(-right - 1) === letters[0].at(-right - 1))) right++
  const prefix = letters[0].slice(0, left).join(''), suffix = right ? letters[0].slice(-right).join('') : ''
  const changing = letters.map(value => value.slice(left, right ? -right : undefined).join(''))
  return { expression: escape(prefix) + variable(changing) + escape(suffix), literal: prefix + suffix }
}

// Learn syntax from explicit examples, not the meaning of the user's story.
// Shared punctuation separates independent changing fields (ID and title).
export function inferBatchExpression(samples: string, options: Pick<BatchPromptRule, 'normalizeWidth' | 'ignoreMarkdown'>) {
  const values = [...new Set(samples.replace(/^\uFEFF/, '').split(/\r?\n/).map(line => normalizeBatchHeading(line, options)).filter(Boolean))]
  if (values.length < 2 || values.length > 8) return { expression: '', warnings: [], error: '请提供 2～8 条不同的标题样例，每行一条。' }
  if (values.some(value => value.length > 256)) return { expression: '', warnings: [], error: '每条标题样例最多 256 个字符。' }
  const groups = new Map<string, string[][]>()
  for (const value of values) {
    const parts = value.split(/([【】[\]（）()｜|:：—=<>《》]+)/u)
    const key = JSON.stringify(parts.filter((_, i) => i % 2))
    groups.set(key, [...groups.get(key) ?? [], parts])
  }
  const patterns: string[] = [], warnings: string[] = []
  for (const parts of groups.values()) {
    if (parts.length === 1) { patterns.push(escape(parts[0].join(''))); continue }
    const fields = parts[0].map((_, index) => commonPart(parts.map(part => part[index])))
    const literal = fields.map(field => field.literal).join('')
    const meaningful = (literal.match(/[\p{L}\p{N}]/gu) ?? []).length
    if (meaningful < 2 && !/[【[（(《<].*[】\]）)》>]/u.test(literal)) {
      patterns.push(...parts.map(part => escape(part.join(''))))
      warnings.push('部分样例没有稳定的共同结构，暂按样例原文匹配；可转到手写模式扩大范围。')
    } else {
      patterns.push(fields.map(field => field.expression).join(''))
      if (meaningful < 2) warnings.push('这条规则主要依赖外层符号，也可能匹配正文中的小标题，请核对分段预览。')
    }
  }
  if (groups.size === values.length) warnings.push('样例格式各不相同，已合并为多个精确匹配项；补充同格式样例后可继续推导。')
  return { expression: patterns.length === 1 ? patterns[0] : `(?:${patterns.join('|')})`, warnings: [...new Set(warnings)], error: '' }
}

// Called only inside a terminable worker in the UI. User regexes must never
// execute on the main thread; even a short regex can backtrack indefinitely.
export function analyzeBatchPrompts(rule: BatchPromptRule): BatchPromptAnalysis {
  const result = emptyBatchAnalysis()
  if (rule.text.length > MAX_BATCH_TEXT || new TextEncoder().encode(rule.text).length > MAX_BATCH_TEXT) return emptyBatchAnalysis('提示词文本不能超过 2MiB。')
  const inferred = rule.mode === 'infer' ? inferBatchExpression(rule.samples, rule) : { expression: rule.expression, error: '', warnings: [] }
  result.expression = inferred.expression
  result.warnings = inferred.warnings
  if (inferred.error) return { ...result, error: inferred.error }
  const source = inferred.expression.trim()
  if (!source || source.length > 1000 || /[\r\n]/.test(source)) return { ...result, error: '表达式应为 1～1000 个字符的单行正则，无需填写两侧 /。' }
  let matcher: RegExp
  try {
    const flags = rule.ignoreCase ? 'iu' : 'u'
    const validated = new RegExp(source, flags)
    matcher = new RegExp(`^(?:${validated.source})$`, flags)
  }
  catch { return { ...result, error: '表达式格式不正确，请检查括号、字符范围和转义。' } }
  if (matcher.test('')) return { ...result, error: '表达式不能匹配空行，请使用明确的标题文字或分隔标记。' }
  const normalized = rule.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.trim()) return result
  const lines = normalized.split('\n')
  if (lines.length > 20000) return { ...result, error: '文本最多支持 20000 行，请分批导入。' }
  for (let i = 0; i < lines.length; i++) {
    if (matcher.test(normalizeBatchHeading(lines[i], rule))) result.matches.push({ line: i + 1, text: lines[i] })
    if (result.matches.length > 100) return { ...result, error: '匹配到超过 100 个标记，请收紧表达式或分批导入。' }
  }
  if (!result.matches.length && rule.boundary === 'heading') return { ...result, error: '未匹配到标题，请检查表达式、样例或匹配选项。' }
  if (!result.matches.length) result.warnings.push('未匹配到分隔行，全文将作为 1 条提示词。')
  const empty: number[] = []
  function append(from: number, to: number, heading = '') {
    const body = lines.slice(from - 1, to).join('\n').trim()
    if (!body) empty.push(result.segments.length + 1)
    const text = heading && rule.keepHeading ? `${heading}\n${body}`.trim() : body
    result.segments.push({ text, heading, from: heading ? from - 1 : from, to })
    result.prompts.push(text)
  }
  if (rule.boundary === 'separator') {
    let from = 1
    for (const marker of result.matches) { append(from, marker.line - 1); from = marker.line + 1 }
    append(from, lines.length)
  } else {
    const first = result.matches[0]
    if (lines.slice(0, first.line - 1).some(line => line.trim())) result.error = `第 ${first.line} 行标题之前还有正文，请先处理这部分内容，避免导入时遗漏。`
    for (let i = 0; i < result.matches.length; i++) {
      const marker = result.matches[i]
      append(marker.line + 1, (result.matches[i + 1]?.line ?? lines.length + 1) - 1, marker.text)
    }
    const headings = result.matches.map(marker => normalizeBatchHeading(marker.text, rule))
    if (new Set(headings).size !== headings.length) result.warnings.push('存在重复标题，请核对各段与目标任务的对应关系；仍按原文顺序导入。')
  }
  if (empty.length) result.error ||= `第 ${empty.join('、')} 段为空，请检查连续或首尾标记。`
  if (result.prompts.length > 100) result.error ||= '每次最多导入 100 条提示词，请分批处理。'
  return result
}

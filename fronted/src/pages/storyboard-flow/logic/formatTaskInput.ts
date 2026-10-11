// Format prose only. References, links and fenced code remain byte-for-byte intact.
export function formatTaskInput(text: string): string {
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { JSON.parse(trimmed); return indentJson(trimmed) } catch { return text }
  }
  return text.split(/(\{\{[^{}]*\}\}|```[\s\S]*?```|https?:\/\/[^\s。！？；]+)/g).map(part => {
    if (/^(\{\{|```|https?:\/\/)/.test(part)) return part
    return part
      .replace(/([。！？!?；;]+[”’」』）》】"']*)[ \t]*/g, (match, ending: string, offset: number, source: string) => ending + (source[offset + match.length] === '\n' ? '' : '\n'))
      .replace(/(\.[”’"']*)[ \t]+(?=\S)/g, '$1\n')
  }).join('').trimEnd()
}

// Only change whitespace between JSON tokens. Preserve large numbers, duplicate
// keys and escaped strings exactly instead of serializing parsed JS values.
function indentJson(text: string): string {
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:]+/g) ?? []
  let depth = 0, out = ''
  const newline = () => '\n' + '  '.repeat(depth)
  tokens.forEach((token, index) => {
    if (token === '{' || token === '[') {
      out += token
      depth++
      if (tokens[index + 1] !== '}' && tokens[index + 1] !== ']') out += newline()
    } else if (token === '}' || token === ']') {
      depth--
      if (tokens[index - 1] !== '{' && tokens[index - 1] !== '[') out += newline()
      out += token
    } else if (token === ',') out += ',' + newline()
    else if (token === ':') out += ': '
    else out += token
  })
  return out
}

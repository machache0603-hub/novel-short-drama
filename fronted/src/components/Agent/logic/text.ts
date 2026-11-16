export function agentTextParts(text: string) {
  return text.split(/(\[[^\]]+\]\(#\/docs\?[^\s)]+\))/g).map(part => {
    const link = /^\[([^\]]+)\]\((#\/docs\?[^\s)]+)\)$/.exec(part)
    return link ? { text: link[1], href: link[2] } : { text: part }
  })
}

import { DOC_TOPICS } from './guides'

export interface DocsMatch { topic: string; section: string; title: string; text: string; link: string }
function terms(text: string) {
  const cleaned = text.toLocaleLowerCase().replace(/[，。？！、的了呢吗怎么如何请帮我]/gu, ' ')
  const words = cleaned.match(/[a-z0-9_-]+|[\p{Script=Han}]+/gu) ?? []
  return [...new Set(words.flatMap(word => /^[\p{Script=Han}]+$/u.test(word) && word.length > 2 ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2)) : [word]))]
}
// 文档数据始终来自原有指南；只在检索时建立章节视图。
export function searchDocs(query: string, limit = 5): DocsMatch[] {
  const tokens = terms(query); if (!tokens.length) return []
  return DOC_TOPICS.flatMap(topic => topic.sections.map(section => {
    const text = [section.intro, ...section.steps ?? [], ...section.tips ?? [], section.note ?? '', section.example?.code ?? '', ...(section.shortcuts ?? []).map(item => `${item.keys}：${item.action}`)].filter(Boolean).join('\n')
    const title = `${topic.title} · ${section.title}`
    const body = text.toLocaleLowerCase(), heading = `${title} ${topic.keywords.join(' ')}`.toLocaleLowerCase()
    const score = tokens.reduce((sum, token) => sum + (heading.includes(token) ? 8 : 0) + (body.includes(token) ? 1 : 0), 0)
    return { score, topic: topic.id, section: section.id, title, text, link: `#/docs?topic=${encodeURIComponent(topic.id)}&section=${encodeURIComponent(section.id)}` }
  })).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.min(5, Math.max(3, limit))).map(({ topic, section, title, text, link }) => ({ topic, section, title, text, link }))
}

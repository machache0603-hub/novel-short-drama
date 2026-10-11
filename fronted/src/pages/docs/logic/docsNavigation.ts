import { DOC_TOPICS } from './guides'
import type { DocSection } from './types'

export function docsHref(topicId: string, sectionId = '') {
  const params = new URLSearchParams({ topic: topicId })
  if (sectionId) params.set('section', sectionId)
  return `#/docs?${params.toString()}`
}

export function readDocsLocation(hash: string) {
  const params = new URLSearchParams(hash.split('?')[1] ?? '')
  const topic = DOC_TOPICS.find((item) => item.id === params.get('topic')) ?? DOC_TOPICS[0]
  const section = topic.sections.find((item) => item.id === params.get('section'))
  return { topicId: topic.id, sectionId: section?.id ?? '' }
}

function sectionText(section: DocSection) {
  return [section.intro, ...(section.steps ?? []), ...(section.tips ?? []), section.note ?? '', section.example?.code ?? '', ...(section.shortcuts ?? []).map((item) => `${item.keys} ${item.action}`)]
}

export function searchDocs(query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return DOC_TOPICS.flatMap((topic) => topic.sections.flatMap((section) => {
    const paragraphs = sectionText(section)
    const haystack = [topic.title, ...topic.keywords, section.title, ...paragraphs].join(' ').toLocaleLowerCase()
    if (!words.every((word) => haystack.includes(word))) return []
    const title = section.title.toLocaleLowerCase()
    const body = paragraphs.join(' ').toLocaleLowerCase()
    const score = words.reduce((total, word) => total + (title.includes(word) ? 100 : body.includes(word) ? 10 : 1), 0)
    const match = paragraphs.find((text) => words.some((word) => text.toLocaleLowerCase().includes(word))) ?? section.intro
    return [{ topicId: topic.id, topicTitle: topic.title, sectionId: section.id, title: section.title, excerpt: match.length > 140 ? match.slice(0, 140) + '…' : match, href: docsHref(topic.id, section.id), score }]
  })).sort((a, b) => b.score - a.score)
}

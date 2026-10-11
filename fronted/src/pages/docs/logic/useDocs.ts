import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { DOC_TOPICS } from './guides'
import { docsHref, readDocsLocation, searchDocs } from './docsNavigation'

const TOPIC_LINKS = DOC_TOPICS.map((topic, index) => ({ ...topic, href: docsHref(topic.id), number: String(index + 1).padStart(2, '0') }))

export function useDocs() {
  const [location, setLocation] = useState(() => readDocsLocation(window.location.hash))
  const [query, setQuery] = useState('')
  const reader = useRef<HTMLDivElement | null>(null)
  const search = useRef<HTMLInputElement | null>(null)
  const setReaderEl = useCallback((el: HTMLDivElement | null) => { reader.current = el }, [])
  const setSearchEl = useCallback((el: HTMLInputElement | null) => { search.current = el }, [])
  const topic = DOC_TOPICS.find((item) => item.id === location.topicId) ?? DOC_TOPICS[0]
  const searching = Boolean(query.trim())
  const results = useMemo(() => searchDocs(query), [query])
  const sectionLinks = topic.sections.map((section, index) => ({ ...section, href: docsHref(topic.id, section.id), number: String(index + 1).padStart(2, '0') }))

  useEffect(() => {
    function onHashChange() { setLocation(readDocsLocation(window.location.hash)); setQuery('') }
    function onShortcut(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    window.addEventListener('hashchange', onHashChange)
    window.addEventListener('keydown', onShortcut)
    return () => { window.removeEventListener('hashchange', onHashChange); window.removeEventListener('keydown', onShortcut) }
  }, [])

  useLayoutEffect(() => {
    const el = reader.current
    if (!el || searching) return
    const section = location.sectionId ? el.querySelector<HTMLElement>(`#docs-section-${location.sectionId}`) : null
    if (section) {
      el.scrollTop += section.getBoundingClientRect().top - el.getBoundingClientRect().top - 24
      section.focus({ preventScroll: true })
    } else el.scrollTop = 0
  }, [location, searching])

  function navigate(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    setQuery('')
    setLocation(readDocsLocation(href))
    // 文档内同步切换并保留浏览历史，避免稍后的 hashchange 清空刚输入的搜索词。
    if (window.location.hash !== href) window.history.pushState(null, '', href)
  }
  function onSearch(value: string) {
    setQuery(value)
    reader.current?.scrollTo({ top: 0 })
    if (!value.trim()) setLocation((current) => ({ ...current, sectionId: '' }))
  }
  function clearSearch() { onSearch(''); search.current?.focus() }
  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && query) { event.preventDefault(); clearSearch() }
  }

  return { topic, topics: TOPIC_LINKS, sectionLinks, activeSection: location.sectionId, query, searching, results,
    navigate, onSearch, clearSearch, onSearchKeyDown, setReaderEl, setSearchEl,
    pageHref: topic.route ? `#/${topic.route}` : undefined, pageLabel: `打开${topic.title}`,
    pageTarget: topic.route === 'storyboard-flow' ? '_blank' : undefined,
    pageTitle: topic.route === 'storyboard-flow' ? '在新标签页打开画布' : undefined,
    resultLabel: `找到 ${results.length} 个相关章节`, sectionCount: `${topic.sections.length} 个章节`,
    guideCount: `${DOC_TOPICS.length} 份指南`, overview: topic.id === 'start',
    featured: TOPIC_LINKS.filter((item) => item.route),
  }
}

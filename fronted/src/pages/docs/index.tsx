import GuideSection from './components/GuideSection'
import { useDocs } from './logic/useDocs'
import styles from './styles/docs.module.css'

export default function DocsPage() {
  const { setReaderEl, setSearchEl, ...docs } = useDocs()
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.identity}><span className={styles.book} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5C9 3.5 5.5 3.5 3 4.5v15c2.5-1 6-1 9 .5 3-1.5 6.5-1.5 9-.5v-15c-2.5-1-6-1-9 .5Zm0 0v15" /><path d="m6.5 8.5 2 .3m6.5 0 2-.3M6.5 12l2 .3m6.5 0 2-.3" /></svg></span><div><h1>使用文档</h1><p>功能指南与操作说明</p></div></div>
        <div className={styles.search} role="search" aria-label="文档搜索">
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input ref={setSearchEl} type="search" aria-label="搜索使用文档" placeholder="搜索功能、操作或快捷键…" value={docs.query} onChange={(event) => docs.onSearch(event.target.value)} onKeyDown={docs.onSearchKeyDown} />
          {docs.query ? <button type="button" className={styles.clear} onClick={docs.clearSearch} aria-label="清除文档搜索">×</button> : <kbd title="Ctrl / ⌘ + K 聚焦搜索">⌘ / Ctrl K</kbd>}
        </div>
      </header>
      <div className={styles.workspace}>
        <aside className={styles.sidebar}>
          <div className={styles.catalogLabel}><span>使用指南</span><small>{docs.guideCount}</small></div>
          <nav className={styles.topicNav} aria-label="文档目录">
            {docs.topics.map((topic) => <a key={topic.id} href={topic.href} className={styles.topicLink} aria-current={!docs.searching && docs.topic.id === topic.id ? 'page' : undefined} onClick={(event) => docs.navigate(event, topic.href)}><span className={styles.topicNumber} aria-hidden="true">{topic.number}</span><span><strong>{topic.title}</strong><small>{topic.summary}</small></span><span className={styles.topicArrow} aria-hidden="true">›</span></a>)}
          </nav>
          <div className={styles.sideNote}><span aria-hidden="true">↗</span><p>从目录选择页面，或搜索一个具体操作。</p></div>
        </aside>
        <div className={styles.reader} ref={setReaderEl}>
          <main className={styles.article} key={docs.searching ? 'search' : docs.topic.id} aria-label={docs.searching ? '文档搜索结果' : `${docs.topic.title}使用指南`}>
            {docs.searching ? <>
              <header className={styles.articleHead}><span className={styles.eyebrow}>搜索文档</span><h2>“{docs.query}”</h2><p role="status">{docs.resultLabel}</p></header>
              {docs.results.length ? <div className={styles.results}>{docs.results.map((result) => <a key={result.href} className={styles.result} href={result.href} onClick={(event) => docs.navigate(event, result.href)}><span className={styles.resultTopic}>{result.topicTitle}</span><h3>{result.title}<span aria-hidden="true">↗</span></h3><p>{result.excerpt}</p></a>)}</div> : <div className={styles.empty}><span aria-hidden="true">⌕</span><h3>没有找到匹配内容</h3><p>试试“视频”“连接点”“粘贴图片”或“记忆池”。</p><button type="button" onClick={docs.clearSearch}>返回使用指南</button></div>}
            </> : <>
              <header className={styles.articleHead}>
                <div className={styles.articleMeta}><span className={styles.eyebrow}>漫剧造梦场 · 使用指南</span><span>{docs.sectionCount}</span></div>
                <div className={styles.titleRow}><h2>{docs.topic.title}</h2>{docs.pageHref && <a className={styles.openPage} href={docs.pageHref} target={docs.pageTarget} rel="noopener noreferrer" title={docs.pageTitle} aria-label={docs.pageTitle ?? docs.pageLabel}>{docs.pageLabel}<span aria-hidden="true">↗</span></a>}</div>
                <p>{docs.topic.description}</p>
              </header>
              {docs.overview && <div className={styles.featured} aria-label="各页面功能指南">{docs.featured.map((topic) => <a key={topic.id} href={topic.href} onClick={(event) => docs.navigate(event, topic.href)}><span className={styles.cardNumber} aria-hidden="true">{topic.number}</span><strong>{topic.title}<span aria-hidden="true">↗</span></strong><p>{topic.summary}</p></a>)}</div>}
              <details className={styles.outline} open>
                <summary>本页内容</summary>
                <nav aria-label="本页章节">{docs.sectionLinks.map((section) => <a key={section.id} href={section.href} aria-current={docs.activeSection === section.id ? 'location' : undefined} onClick={(event) => docs.navigate(event, section.href)}><span aria-hidden="true">{section.number}</span>{section.title}</a>)}</nav>
              </details>
              {docs.sectionLinks.map((section) => <GuideSection key={section.id} section={section} number={section.number} active={docs.activeSection === section.id} />)}
              <footer className={styles.footer}><span>按页面查阅，按步骤操作。</span><a href={docs.topics[0].href} onClick={(event) => docs.navigate(event, docs.topics[0].href)}>返回快速开始 <span aria-hidden="true">↑</span></a></footer>
            </>}
          </main>
        </div>
      </div>
    </div>
  )
}

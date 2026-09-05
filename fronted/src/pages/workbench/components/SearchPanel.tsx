import type { WorkbenchController } from '../logic/useWorkbench'
import { IconFile, IconSearch } from './Icons'
import styles from '../styles/searchPanel.module.css'

interface SearchPanelProps {
  wb: WorkbenchController
}

export default function SearchPanel({ wb }: SearchPanelProps) {
  return (
    <div>
      <div className={styles.box}>
        <IconSearch className={styles.boxIcon} />
        <input
          className={styles.input}
          type="search"
          placeholder="在当前来源中搜索内容…"
          aria-label="全局搜索"
          autoFocus
          value={wb.query}
          onChange={(e) => wb.onQueryChange(e.target.value)}
        />
      </div>
      <div className={styles.meta}>{wb.searchMeta}</div>
      {wb.hits?.map((hit) => (
        <div key={hit.path}>
          <div className={styles.hitFile}>
            <IconFile />
            {hit.name}
          </div>
          {hit.snippets.map((s, i) => (
            <button key={i} className={styles.hit} onClick={() => wb.openSearchHit(hit)}>
              {s.before}
              <mark>{s.match}</mark>
              {s.after}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

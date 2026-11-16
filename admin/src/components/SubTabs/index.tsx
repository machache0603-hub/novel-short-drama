import { panelId, tabId, useSubTabs, type SubTabItem } from './logic/useSubTabs'
import styles from './styles/subTabs.module.css'

interface Props {
  label: string
  idPrefix: string
  tabs: SubTabItem[]
  active: string
  onSelect: (id: string) => void
}

export default function SubTabs({ label, idPrefix, tabs, active, onSelect }: Props) {
  const { onKeyDown } = useSubTabs(tabs, active, onSelect)
  return (
    <div className={styles.tabs} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map(tab => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={tabId(idPrefix, tab.id)}
          aria-selected={tab.id === active}
          aria-controls={panelId(idPrefix)}
          tabIndex={tab.id === active ? 0 : -1}
          className={styles.tab}
          onClick={() => onSelect(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

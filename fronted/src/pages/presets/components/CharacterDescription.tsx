import { useCharacterDescription } from '../logic/useCharacterDescription'
import styles from '../styles/characterDescription.module.css'

interface Props {
  content: string
  emptyText: string
}

export default function CharacterDescription({ content, emptyText }: Props) {
  const { expanded, hasMore, setTextEl, toggleExpanded } = useCharacterDescription(content)

  return (
    <dd className={styles.root}>
      <span ref={setTextEl} className={styles.text} data-expanded={expanded}>
        {content || emptyText}
      </span>
      {hasMore && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={expanded}
          onClick={toggleExpanded}
        >
          {expanded ? '收起' : '更多'}
        </button>
      )}
    </dd>
  )
}

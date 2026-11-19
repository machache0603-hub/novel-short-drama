import type { ReferenceMatchUi } from '../logic/useReferenceMatch'
import styles from '../styles/referenceMatch.module.css'

type Row = ReferenceMatchUi['groups'][number]['rows'][number]
interface Props { row: Row; active: boolean; onSelect: (index: number) => void }

export default function ReferenceMatchItem({ row, active, onSelect }: Props) {
  return <button type="button" className={styles.item} aria-current={active || undefined} aria-label={`${row.mappingName}：${row.status}`} data-state={row.state} data-ai={row.aiPicked || undefined} onClick={() => onSelect(row.index)}>
    <span className={styles.itemThumb}>{row.chosen ? <img src={row.chosen.thumb} alt="" loading="lazy" /> : <span aria-hidden="true">?</span>}</span>
    <span className={styles.itemText}><strong>{row.mappingName || '未命名'}</strong><small>{row.status}</small></span>
    <span className={styles.dot} aria-hidden="true" />
  </button>
}

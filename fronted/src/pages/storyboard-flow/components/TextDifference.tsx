import { useTextDifference } from '../logic/textDifference'
import styles from '../styles/inputSources.module.css'
interface Props { before: string; after: string; beforeLabel: string; afterLabel: string }
export default function TextDifference({ before, after, beforeLabel, afterLabel }: Props) {
  const diff = useTextDifference(before, after)
  return <div className={styles.difference}>
    <section><h4>{beforeLabel}</h4><pre>{diff.prefix}<mark className={styles.removed}>{diff.removed}</mark>{diff.suffix}{!before && '（空）'}</pre></section>
    <section><h4>{afterLabel}</h4><pre>{diff.prefix}<mark className={styles.added}>{diff.added}</mark>{diff.suffix}{!after && '（空）'}</pre></section>
  </div>
}

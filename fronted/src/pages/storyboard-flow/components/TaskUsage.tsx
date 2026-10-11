import type { Usage } from '../../../api/wallet'
import { taskUsage } from '../logic/taskUsage'
import styles from '../styles/taskUsage.module.css'
interface Props { usage?: Usage }
export default function TaskUsage({ usage }: Props) {
 const view = taskUsage(usage)
 return <span className={styles.usage} title={view.title} aria-label={`任务消费：${view.cost}${view.tokens ? `，${view.tokens}` : ''}`}><span>{view.cost}</span>{view.tokens && <small>{view.tokens}</small>}</span>
}

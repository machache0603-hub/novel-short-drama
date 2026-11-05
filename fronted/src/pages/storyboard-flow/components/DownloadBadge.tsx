import { useDownloadBadge } from '../logic/useDownloadBadge'
import styles from '../styles/downloadBadge.module.css'

interface Props { assetId?: string; placement?: 'card' | 'result' | 'viewer' }
export default function DownloadBadge({ assetId, placement = 'card' }: Props) {
  const badge = useDownloadBadge(assetId)
  return badge && <span className={`${styles.badge} ${styles[placement]} ${styles[badge.status]}`} data-download-status={badge.status} data-asset-id={assetId} title={badge.title} aria-label={`${badge.label}：${badge.title}`}><span aria-hidden="true">{badge.status === 'saved' ? '✓' : '↓'}</span>{badge.label}{badge.unsynced && <span title="等待同步">·</span>}</span>
}

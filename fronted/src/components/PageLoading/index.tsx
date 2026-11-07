import { createPortal } from 'react-dom'
import { usePageLoading } from './logic/usePageLoading'
import styles from './styles/pageLoading.module.css'

interface Props { label?: string }

export default function PageLoading({ label = '正在加载…' }: Props) {
  const target = usePageLoading()
  return target ? createPortal(<div className={styles.screen} role="status" aria-live="polite" data-page-loading>{label}</div>, target) : null
}

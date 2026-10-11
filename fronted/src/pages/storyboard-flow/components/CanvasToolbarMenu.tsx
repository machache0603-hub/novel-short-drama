import type { ReactNode } from 'react'
import { useCanvasToolbarMenu } from '../logic/useCanvasToolbarMenu'
import styles from '../styles/topBar.module.css'
export default function CanvasToolbarMenu({ children }: { children: ReactNode }) {
  const { setMenuEl, onKeyDown, onClick } = useCanvasToolbarMenu()
  return <details ref={setMenuEl} className={styles.more} onKeyDown={onKeyDown} onClick={onClick}><summary aria-label="更多画布操作">···</summary><div className={styles.morePanel}>{children}</div></details>
}

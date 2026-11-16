import type { ReactNode } from 'react'
import Icon from '../../../components/Icon'
import styles from '../styles/topbar.module.css'

interface Props {
  drawerOpen: boolean
  onOpenDrawer: () => void
  setMenuButtonEl: (el: HTMLButtonElement | null) => void
  onOpenPalette: () => void
  pageLabel: string
  children: ReactNode
}

export default function Topbar({ drawerOpen, onOpenDrawer, setMenuButtonEl, onOpenPalette, pageLabel, children }: Props) {
  return (
    <header className={styles.topbar}>
      <button ref={setMenuButtonEl} type="button" className={styles.menu} aria-label="打开导航" aria-expanded={drawerOpen} aria-controls="admin-sidebar" onClick={onOpenDrawer}>
        <Icon name="menu" size={18} />
      </button>
      <span className={styles.mobileTitle}>{pageLabel}</span>
      <button type="button" className={styles.search} onClick={onOpenPalette} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" aria-label="快速跳转页面">
        <Icon name="search" size={15} />
        <span className={styles.searchText}>快速跳转页面…</span>
        <span className={styles.kbd} aria-hidden="true">Ctrl K</span>
      </button>
      <div className={styles.tools}>{children}</div>
    </header>
  )
}

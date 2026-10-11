import type { ReactNode } from 'react'
import { useVirtualRows } from '../logic/useVirtualRows'
import styles from '../styles/virtualRows.module.css'

interface Props<T> {
  items: T[]
  kind: 'tasks' | 'logs'
  children: (item: T, index: number) => ReactNode
}

export default function VirtualRows<T>({ items, kind, children }: Props<T>) {
  const { rows, setScrollEl, onScroll, setTopEl, setBottomEl } = useVirtualRows(items, kind === 'tasks' ? 68 : 28)
  return (
    <div className={`${styles.scroll} ${styles[kind]}`} ref={setScrollEl} onScroll={onScroll} data-scroll>
      <div ref={setTopEl} aria-hidden="true" />
      {rows.map(({ item, index }) => <div key={index} className={styles.row}>{children(item, index)}</div>)}
      <div ref={setBottomEl} aria-hidden="true" />
    </div>
  )
}

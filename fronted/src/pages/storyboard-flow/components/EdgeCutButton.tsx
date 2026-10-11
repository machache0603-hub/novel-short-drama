import type { KeyboardEvent } from 'react'
import { stopContextMenu } from '../logic/useFlowContextMenu'
import styles from '../styles/edgeCutButton.module.css'

interface Props {
  setMenuEl: (el: HTMLDivElement | null) => void
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  onDelete: () => void
}

export default function EdgeCutButton({ setMenuEl, onKeyDown, onDelete }: Props) {
  return <div ref={setMenuEl} className={styles.cut} onKeyDown={onKeyDown} onContextMenu={stopContextMenu}>
    <button type="button" aria-label="剪断连线" title="删除此连线（可撤销）" onClick={onDelete}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" />
        <path d="m8.2 8.2 12.3 12.3M8.2 15.8 20.5 3.5" />
      </svg>
    </button>
  </div>
}

import type { CtxMenuState } from '../logic/types'
import { IconFile, IconFilePlus, IconFolderPlus, IconPencil, IconTrash } from './Icons'
import styles from '../styles/contextMenu.module.css'

interface ContextMenuProps {
  menu: CtxMenuState | null
  setMenuEl: (el: HTMLDivElement | null) => void
  onOpen: () => void
  onNewFile: () => void
  onNewDir: () => void
  onRename: () => void
  onDelete: () => void
}

export default function ContextMenu({
  menu,
  setMenuEl,
  onOpen,
  onNewFile,
  onNewDir,
  onRename,
  onDelete,
}: ContextMenuProps) {
  if (!menu) return null
  const isDir = menu.node.type === 'dir'
  return (
    <div className={styles.menu} ref={setMenuEl} role="menu">
      {!isDir && (
        <button role="menuitem" onClick={onOpen}>
          <IconFile />
          打开
        </button>
      )}
      {isDir && (
        <>
          <button role="menuitem" onClick={onNewFile}>
            <IconFilePlus />
            新建文件
          </button>
          <button role="menuitem" onClick={onNewDir}>
            <IconFolderPlus />
            新建文件夹
          </button>
        </>
      )}
      <button role="menuitem" onClick={onRename}>
        <IconPencil />
        重命名
      </button>
      <div className={styles.sep} />
      <button role="menuitem" className={styles.danger} onClick={onDelete}>
        <IconTrash />
        删除
      </button>
    </div>
  )
}

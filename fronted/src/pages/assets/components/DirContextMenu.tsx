import styles from '../styles/ctxMenu.module.css'

// 侧栏目录树的右键菜单:窄化 props(含定位用回调 ref),不整包接收主 hook 对象
interface DirContextMenuProps {
  menu: { path: string } | null
  setMenuEl: (el: HTMLDivElement | null) => void
  onOpen: () => void
  onNewSub: () => void
  onRename: () => void
  onDelete: () => void
}

export default function DirContextMenu({ menu, setMenuEl, onOpen, onNewSub, onRename, onDelete }: DirContextMenuProps) {
  if (!menu) return null
  return (
    <div className={styles.menu} data-ctxmenu="true" role="menu" ref={setMenuEl}>
      <div className={styles.head}>{menu.path || '全部资产'}</div>
      <button className={styles.item} role="menuitem" onClick={onOpen}>
        打开目录
      </button>
      <button className={styles.item} role="menuitem" onClick={onNewSub}>
        新建子目录…
      </button>
      {menu.path !== '' && (
        <>
          <button className={styles.item} role="menuitem" onClick={onRename}>
            重命名目录…
          </button>
          <div className={styles.sep} />
          <button className={`${styles.item} ${styles.danger}`} role="menuitem" onClick={onDelete}>
            删除目录(连同其中资产)
          </button>
        </>
      )}
    </div>
  )
}

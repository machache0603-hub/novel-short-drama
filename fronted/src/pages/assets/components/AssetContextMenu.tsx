import type { CtxMenuState } from '../logic/useAssets'
import type { AssetItem } from '../logic/types'
import styles from '../styles/ctxMenu.module.css'

interface AssetContextMenuProps {
  menu: CtxMenuState | null
  selItems: AssetItem[]
  supportsTags: boolean
  setMenuEl: (el: HTMLDivElement | null) => void
  onPreview: () => void
  onRename: () => void
  onEditTags: () => void
  onCopy: () => void
  onPaste: () => void
  clipboardCount: number
  onDownload: (it: AssetItem | null) => void
  onDelete: () => void
  onCreateDir: () => void
  onPickFiles: () => void
  onPickFolder: () => void
}

export default function AssetContextMenu({
  menu,
  selItems,
  supportsTags,
  setMenuEl,
  onPreview,
  onRename,
  onEditTags,
  onCopy,
  onPaste,
  clipboardCount,
  onDownload,
  onDelete,
  onCreateDir,
  onPickFiles,
  onPickFolder,
}: AssetContextMenuProps) {
  if (!menu) return null
  const single = selItems.length === 1
  const count = selItems.length
  return (
    <div className={styles.menu} data-ctxmenu="true" role="menu" ref={setMenuEl}>
      {menu.onItem ? (
        <>
          <div className={styles.head}>{single ? selItems[0]?.name : `已选中 ${count} 个资产`}</div>
          {single && (
            <button className={styles.item} role="menuitem" onClick={onPreview}>
              预览 <small>双击同效</small>
            </button>
          )}
          {single && (
            <button className={styles.item} role="menuitem" onClick={onRename}>
              重命名
            </button>
          )}
          {supportsTags && (
            <button className={styles.item} role="menuitem" onClick={onEditTags}>
              {single ? '编辑标签' : `批量加标签(${count})`}
            </button>
          )}
          <button className={styles.item} role="menuitem" onClick={onCopy}>
            {single ? '复制' : `复制(${count})`} <small>Ctrl+C</small>
          </button>
          {single && (
            <button className={styles.item} role="menuitem" onClick={() => onDownload(selItems[0])}>
              下载
            </button>
          )}
          <div className={styles.sep} />
          <button className={`${styles.item} ${styles.danger}`} role="menuitem" onClick={onDelete}>
            {single ? '删除' : `删除选中(${count})`}
          </button>
        </>
      ) : (
        <>
          <button className={styles.item} role="menuitem" onClick={onCreateDir}>
            新建目录
          </button>
          {clipboardCount > 0 && (
            <button className={styles.item} role="menuitem" onClick={onPaste}>
              粘贴({clipboardCount}) <small>Ctrl+V</small>
            </button>
          )}
          <button className={styles.item} role="menuitem" onClick={onPickFiles}>
            上传文件 <small>可多选</small>
          </button>
          <button className={styles.item} role="menuitem" onClick={onPickFolder}>
            上传文件夹 <small>保留层级</small>
          </button>
        </>
      )}
    </div>
  )
}

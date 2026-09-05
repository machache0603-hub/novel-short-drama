import styles from '../styles/characters.module.css'

// 画布/名册/资产库共用的右键菜单:窄化 props(含定位用回调 ref),不整包接收主 hook 对象
interface GraphMenuProps {
  menu: { kind: 'canvas' | 'node' | 'refimg' | 'roster' | 'libimg' } | null
  menuElRef: (el: HTMLDivElement | null) => void
  onClose: () => void
  onNewCharacter: () => void
  onInsert: (kind: 'canvas-char' | 'canvas-ref', source: 'asset' | 'upload') => void
  onEditCharacter: () => void
  onStartLink: () => void
  onPickPrimary: () => void
  onRemoveFromCanvas: () => void
  onDeleteCharacter: () => void
  onDeleteRefImage: () => void
  onRenameLibAsset: () => void
  onDeleteLibAsset: () => void
}

export default function GraphMenu({
  menu,
  menuElRef,
  onClose,
  onNewCharacter,
  onInsert,
  onEditCharacter,
  onStartLink,
  onPickPrimary,
  onRemoveFromCanvas,
  onDeleteCharacter,
  onDeleteRefImage,
  onRenameLibAsset,
  onDeleteLibAsset,
}: GraphMenuProps) {
  if (!menu) return null
  return (
    <div
      className={styles.menuOverlay}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onContextMenu={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className={styles.menu} ref={menuElRef} role="menu">
        {menu.kind === 'canvas' && (
          <>
            <button role="menuitem" onClick={onNewCharacter}>
              新建角色(先填名字,不必传图)…
            </button>
            <div className={styles.menuSep} />
            <div className={styles.menuLabel}>插入图片</div>
            <button role="menuitem" onClick={() => onInsert('canvas-char', 'asset')}>
              从资产库 · 作为新角色…
            </button>
            <button role="menuitem" onClick={() => onInsert('canvas-char', 'upload')}>
              本地上传 · 作为新角色…
            </button>
            <div className={styles.menuSep} />
            <button role="menuitem" onClick={() => onInsert('canvas-ref', 'asset')}>
              从资产库 · 作为参考图…
            </button>
            <button role="menuitem" onClick={() => onInsert('canvas-ref', 'upload')}>
              本地上传 · 作为参考图…
            </button>
          </>
        )}
        {menu.kind === 'node' && (
          <>
            <button role="menuitem" onClick={onEditCharacter}>
              编辑角色
            </button>
            <button role="menuitem" onClick={onStartLink}>
              建立关系(点选另一张卡)
            </button>
            <button role="menuitem" onClick={onPickPrimary}>
              更换主形象…
            </button>
            <div className={styles.menuSep} />
            <button role="menuitem" onClick={onRemoveFromCanvas}>
              从画布移除(保留角色)
            </button>
            <button role="menuitem" className={styles.menuDanger} onClick={onDeleteCharacter}>
              删除角色
            </button>
          </>
        )}
        {menu.kind === 'roster' && (
          <>
            <button role="menuitem" onClick={onEditCharacter}>
              编辑角色
            </button>
            <div className={styles.menuSep} />
            <button role="menuitem" className={styles.menuDanger} onClick={onDeleteCharacter}>
              删除角色
            </button>
          </>
        )}
        {menu.kind === 'libimg' && (
          <>
            <button role="menuitem" onClick={onRenameLibAsset}>
              重命名…
            </button>
            <div className={styles.menuSep} />
            <button role="menuitem" className={styles.menuDanger} onClick={onDeleteLibAsset}>
              删除资产
            </button>
          </>
        )}
        {menu.kind === 'refimg' && (
          <button role="menuitem" className={styles.menuDanger} onClick={onDeleteRefImage}>
            删除参考图
          </button>
        )}
      </div>
    </div>
  )
}

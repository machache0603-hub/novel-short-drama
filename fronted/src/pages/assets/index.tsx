import RemoteConnect from '../../components/RemoteConnect'
import AssetContextMenu from './components/AssetContextMenu'
import DirContextMenu from './components/DirContextMenu'
import AssetDialog from './components/AssetDialog'
import AssetGrid from './components/AssetGrid'
import AssetLightbox from './components/AssetLightbox'
import AssetSideBar from './components/AssetSideBar'
import AssetToolbar from './components/AssetToolbar'
import { useAssets } from './logic/useAssets'
import styles from './styles/page.module.css'

export default function AssetsPage() {
  const as = useAssets()

  return (
    <div className={styles.page}>
      <AssetSideBar as={as} setPanelEl={as.setSidebarEl} />
      <div
        className={styles.vResizer}
        role="separator"
        aria-orientation="vertical"
        title="拖拽调整宽度"
        onMouseDown={as.onSidebarResizeStart}
      />
      <main className={styles.main}>
        <AssetToolbar as={as} />
        <AssetGrid
          loading={as.loading}
          view={as.view}
          shown={as.shown}
          childDirs={as.childDirs}
          selIds={as.selIds}
          showFolders={as.kindFilter === 'all' && !as.tagFilter && as.q.trim() === ''}
          setContentEl={as.setContentEl}
          setMarqueeEl={as.setMarqueeEl}
          onCanvasMouseDown={as.onCanvasMouseDown}
          onCanvasContextMenu={as.onCanvasContextMenu}
          selectItem={as.selectItem}
          onItemContextMenu={as.onItemContextMenu}
          draggingIds={as.draggingIds}
          onItemDragStart={as.onItemDragStart}
          onItemDragEnd={as.onItemDragEnd}
          onItemDragOver={as.onItemDragOver}
          onItemDrop={as.onItemDrop}
          onDirDragOver={as.onDirDragOver}
          onDirDrop={as.onDirDrop}
          onDirContextMenu={as.onDirContextMenu}
          openLightbox={as.openLightbox}
          setDir={as.setDir}
        />
        <div className={styles.statusbar}>
          <span className={styles.dot} />
          <span>
            {as.totalShown} 个资产
            {as.selIds.size > 0 ? ` · 已选 ${as.selIds.size} 项` : ''} · {as.sourceLabel}
          </span>
          <span className={styles.hint}>左键选中/框选 · 拖拽卡片排序 · 拖到目录即移动 · 拖出浏览器可存到其他软件 · 右键编辑</span>
        </div>
      </main>

      <AssetContextMenu
        menu={as.ctxMenu}
        selItems={as.selItems}
        supportsTags={as.supportsTags}
        setMenuEl={as.setCtxMenuEl}
        onPreview={as.previewSel}
        onRename={as.renameSel}
        onEditTags={as.editTagsSel}
        onCopy={as.copySel}
        onPaste={as.pasteClipboard}
        clipboardCount={as.clipboard.length}
        onDownload={as.download}
        onDelete={as.deleteSel}
        onCreateDir={as.createDirHere}
        onPickFiles={as.pickFiles}
        onPickFolder={as.pickFolder}
      />
      <DirContextMenu
        menu={as.dirMenu}
        setMenuEl={as.setDirMenuEl}
        onOpen={as.dirMenuOpen}
        onNewSub={as.dirMenuNewSub}
        onRename={as.dirMenuRename}
        onDelete={as.dirMenuDelete}
      />
      <AssetDialog as={as} />
      <RemoteConnect rc={as.remote} />
      <AssetLightbox as={as} />
      {as.dropActive && (
        <div className={styles.dropOverlay}>
          <div className={styles.dropInner}>
            <b>松手上传到「{as.dir || '全部资产'}」</b>
            <small>支持图片 · 音频 · 视频 · 任意文件,可一次多个</small>
          </div>
        </div>
      )}
      {as.toast && <div className={styles.toast}>{as.toast}</div>}
    </div>
  )
}

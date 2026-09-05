import RemoteConnect from '../../components/RemoteConnect'
import ConfirmDialog from './components/ConfirmDialog'
import ContextMenu from './components/ContextMenu'
import EditorArea from './components/EditorArea'
import HighlightDialog from './components/HighlightDialog'
import LinkDialog from './components/LinkDialog'
import OutlinePanel from './components/OutlinePanel'
import RestoreBar from './components/RestoreBar'
import SideBar from './components/SideBar'
import StatusBar from './components/StatusBar'
import TabBar from './components/TabBar'
import Toast from './components/Toast'
import Toolbar from './components/Toolbar'
import { useWorkbench } from './logic/useWorkbench'
import styles from './styles/workbench.module.css'

export default function WorkbenchPage() {
  const wb = useWorkbench()

  return (
    <div className={styles.app}>
      <SideBar wb={wb} setPanelEl={wb.setSidebarEl} />
      <div
        className={styles.vResizer}
        role="separator"
        aria-orientation="vertical"
        title="拖拽调整宽度"
        onMouseDown={wb.onSidebarResizeStart}
      />
      <main className={styles.main}>
        <TabBar wb={wb} />
        <RestoreBar wb={wb} />
        <Toolbar wb={wb} />
        <EditorArea
          hasActive={wb.active !== null}
          codeMode={wb.activeIsCode}
          lineNums={wb.lineNums}
          setEditorEl={wb.setEditorEl}
          setGutterEl={wb.setGutterEl}
          setMilesEl={wb.setMilesEl}
          setScrollerEl={wb.setScrollerEl}
          onEditorInput={wb.onEditorInput}
          onEditorPaste={wb.onEditorPaste}
		  onEditorDrop={wb.onEditorDrop}
          onEditorClick={wb.onEditorClick}
          onEditorKeyDown={wb.onEditorKeyDown}
          onEditorKeyUp={wb.onEditorKeyUp}
          onEditorMouseUp={wb.onEditorMouseUp}
          onCanvasMouseMove={wb.onCanvasMouseMove}
          onCanvasMouseLeave={wb.onCanvasMouseLeave}
          onCanvasScroll={wb.onCanvasScroll}
          onGutterPlus={wb.onGutterPlus}
          onGutterMenu={wb.onGutterMenu}
          slashMenu={wb.slashMenu}
          slashItems={wb.slashItems}
          onSlashPick={wb.onSlashPick}
          onSlashHover={wb.onSlashHover}
          selBar={wb.selBar}
          onSelAction={wb.onSelAction}
          blockMenu={wb.blockMenu}
          onBlockAction={wb.onBlockAction}
        />
        <StatusBar wb={wb} />
      </main>
      {wb.outlineVisible && <OutlinePanel wb={wb} />}
      <ContextMenu
        menu={wb.ctxMenu}
        setMenuEl={wb.setCtxMenuEl}
        onOpen={wb.ctxOpen}
        onNewFile={wb.ctxNewFile}
        onNewDir={wb.ctxNewDir}
        onRename={wb.ctxRename}
        onDelete={wb.ctxDelete}
      />
      <ConfirmDialog wb={wb} />
      <HighlightDialog wb={wb} />
      <LinkDialog wb={wb} />
      <RemoteConnect rc={wb.remote} />
      {wb.toast && <Toast message={wb.toast} />}
    </div>
  )
}

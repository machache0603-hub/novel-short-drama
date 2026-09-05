import AiPromptDialog from './components/AiPromptDialog'
import AssetPickerDialog from './components/AssetPickerDialog'
import AttachMentionMenu from './components/AttachMentionMenu'
import RefPreview from './components/RefPreview'
import BottomDrawer from './components/BottomDrawer'
import FlowCanvas from './components/FlowCanvas'
import FlowContextMenu from './components/FlowContextMenu'
import FlowToast from './components/FlowToast'
import FlowTopBar from './components/FlowTopBar'
import InputDialog from './components/InputDialog'
import TaskInstrDialog from './components/TaskInstrDialog'
import LibraryPanel from './components/LibraryPanel'
import ModelSettingsDialog from './components/ModelSettingsDialog'
import NodeSettingsPanel from './components/NodeSettingsPanel'
import { useStoryboardFlow } from './logic/useStoryboardFlow'
import styles from './styles/flow.module.css'

export default function StoryboardFlowPage() {
  const flow = useStoryboardFlow()

  return (
    <div className={styles.page}>
      <FlowTopBar flow={flow} />
      <div className={styles.body}>
        {flow.sidebarOpen ? (
          <>
            <LibraryPanel flow={flow} setPanelEl={flow.setSidebarEl} />
            <div
              className={styles.vResizer}
              role="separator"
              aria-orientation="vertical"
              title="拖拽调整宽度"
              onMouseDown={flow.onSidebarResizeStart}
            />
          </>
        ) : (
          <button
            className={styles.sidebarReopen}
            title="显示节点库"
            aria-label="显示节点库"
            onClick={flow.toggleSidebar}
          >
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 3.5 10.5 8 6 12.5" />
            </svg>
          </button>
        )}
        <FlowCanvas
          loaded={flow.loaded}
          nodeViews={flow.nodeViews}
          edgeViews={flow.edgeViews}
          connecting={flow.connecting}
          zoomPct={flow.zoomPct}
          setWrapEl={flow.setWrapEl}
          setWorldEl={flow.setWorldEl}
          setGhostEl={flow.setGhostEl}
          setMarqueeEl={flow.setMarqueeEl}
          nodeElRef={flow.nodeElRef}
          edgeElRef={flow.edgeElRef}
          onCanvasMouseDown={flow.onCanvasMouseDown}
          onNodeMouseDown={flow.onNodeMouseDown}
          onPortMouseDown={flow.onPortMouseDown}
          onEdgeClick={flow.onEdgeClick}
          onCanvasContextMenu={flow.onCanvasContextMenu}
          onNodeContextMenu={flow.onNodeContextMenu}
          onNodeSettingsClick={flow.onNodeSettingsClick}
          onNodeDeleteClick={flow.onNodeDeleteClick}
          onNodeDoubleClick={flow.onNodeDoubleClick}
          onNodeRenameStart={flow.startRenameNode}
          onNodeRenameCommit={flow.commitRenameNode}
          onNodeRunClick={flow.onNodeRunClick}
          onNodeResumeClick={flow.onNodeResumeClick}
          zoomIn={flow.zoomIn}
          zoomOut={flow.zoomOut}
          zoomReset={flow.zoomReset}
        />
        <NodeSettingsPanel flow={flow} />
      </div>
      {flow.drawerVisible && (
        <BottomDrawer flow={flow} setPanelEl={flow.setDrawerEl} onResizeStart={flow.onDrawerResizeStart} />
      )}
      <FlowContextMenu
        menu={flow.ctxMenu}
        templates={flow.templates}
        setMenuEl={flow.setCtxMenuEl}
        onAddBlank={flow.ctxAddBlank}
        onResume={flow.ctxResume}
        onAddTemplate={flow.ctxAddTemplate}
        onAiCreate={flow.ctxOpenAiCreate}
        onAiPolish={flow.ctxOpenAiPolish}
        onEditNode={flow.ctxEditNode}
        onRename={flow.ctxRename}
        onSaveTemplate={flow.ctxSaveTemplate}
        onDuplicate={flow.ctxDuplicate}
        onDelete={flow.ctxDelete}
      />
      <InputDialog flow={flow} setEditorEl={flow.setInputEditorEl} />
      <TaskInstrDialog flow={flow} setEditorEl={flow.setInstrEditorEl} setPromptEl={flow.setPromptEditorEl} />
      <AssetPickerDialog flow={flow} />
      {/* 节点附件上传的隐藏文件框:任务指令弹窗与输入内容弹窗共用 */}
      <input id="wfAttachInput" type="file" multiple hidden onChange={flow.onAttachFilesInput} />
      {/* @ 提及菜单:跟随编辑器光标定位 */}
      {flow.mentionOpenFor && (
        <AttachMentionMenu
          items={flow.mentionItems}
          active={flow.mentionActive}
          setMenuEl={flow.setMentionMenuEl}
          onPick={flow.pickMention}
          onHover={flow.onMentionHover}
        />
      )}
      {/* 引用卡片的悬浮放大预览(位置由 hook 直接写样式) */}
      <RefPreview setEl={flow.setRefPreviewEl} />
      <ModelSettingsDialog flow={flow} />
      <AiPromptDialog flow={flow} />
      {flow.toast && <FlowToast message={flow.toast} />}
    </div>
  )
}

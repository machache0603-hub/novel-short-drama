import { CANVAS_MEDIA_ACCEPT } from '../logic/canvasImages'
import CanvasToolRail from './CanvasToolRail'
import ImageTaskPanel from './ImageTaskPanel'
import AiPromptDialog from './AiPromptDialog'
import AssetPickerDialog from './AssetPickerDialog'
import AttachMentionMenu from './AttachMentionMenu'
import RefPreview from './RefPreview'
import BottomDrawer from './BottomDrawer'
import FlowCanvas from './FlowCanvas'
import FlowContextMenu from './FlowContextMenu'
import InputSourcesDialog from './InputSourcesDialog'
import VideoComparisonDialog from './VideoComparisonDialog'
import RunCheckDialog from './RunCheckDialog'
import FlowToast from './FlowToast'
import FlowTopBar from './FlowTopBar'
import TaskInstrDialog from './TaskInstrDialog'
import LibraryPanel from './LibraryPanel'
import ModelSettingsDialog from './ModelSettingsDialog'
import NodeSettingsPanel from './NodeSettingsPanel'
import MediaViewer from './MediaViewer'
import NodeResultsPanel from './NodeResultsPanel'
import { useStoryboardFlow } from '../logic/useStoryboardFlow'
import styles from '../styles/flow.module.css'

export default function StoryboardFlowEditor({ initialWorkflowId, userId }: { initialWorkflowId: string; userId?: number }) {
  const flow = useStoryboardFlow(initialWorkflowId, userId)

  return (
    <div className={styles.page}>
      <FlowTopBar flow={flow} />
      <NodeResultsPanel history={flow.resultHistory} />
      <div className={styles.body}>
        <LibraryPanel flow={flow} setPanelEl={flow.setSidebarEl} />
        <FlowCanvas
          onNodeImageAction={flow.onNodeImageAction}
          onNodeImageHistory={flow.onNodeImageHistory}
          onImageDragOver={flow.onCanvasImageDragOver}
          onImageDrop={flow.onCanvasImageDrop}
          loaded={flow.loaded}
          nodeViews={flow.canvasNodeViews}
          allNodes={flow.nodeViews}
          groups={flow.canvasGroups}
          selectionCount={flow.selectionCount}
          onGroup={flow.createGroup}
          onRenameGroup={flow.renameGroup}
          onToggleGroup={flow.toggleGroup}
          onDissolveGroup={flow.dissolveGroup}
          onGroupMouseDown={flow.onGroupMouseDown}
          onLocate={flow.focusTask}
          onNavigate={flow.navigateCanvas}
          edgeViews={flow.edgeViews}
          connecting={flow.connecting}
          zoomPct={flow.zoomPct}
          setWrapEl={flow.setWrapEl}
          setWorldEl={flow.setWorldEl}
          setGhostEl={flow.setGhostEl}
          setAlignmentEl={flow.setAlignmentEl}
          setMarqueeEl={flow.setMarqueeEl}
          nodeElRef={flow.nodeElRef}
          onImageSize={flow.onImageSize}
          edgeElRef={flow.edgeElRef}
          onCanvasMouseDown={flow.onCanvasMouseDown}
          onNodeMouseDown={flow.onNodeMouseDown}
          onPortMouseDown={flow.onPortMouseDown}
          onPortContextMenu={flow.onPortContextMenu}
          onEdgeClick={flow.onEdgeClick}
          onEdgeContextMenu={flow.onEdgeContextMenu}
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
        <CanvasToolRail flow={flow} />
        <TaskInstrDialog flow={flow} />
        <ImageTaskPanel flow={flow} />
        <NodeSettingsPanel flow={flow} setEditorEl={flow.setInputEditorEl} />
      </div>
      {flow.drawerVisible && (
        <BottomDrawer flow={flow} setPanelEl={flow.setDrawerEl} onResizeStart={flow.onDrawerResizeStart} />
      )}
      <FlowContextMenu
        onUndo={flow.undoEdit} onRedo={flow.redoEdit} canUndo={flow.canUndo} canRedo={flow.canRedo}
        menu={flow.ctxMenu}
        templates={flow.templates}
        setMenuEl={flow.setCtxMenuEl}
        onMenuKeyDown={flow.onMenuKeyDown}
        canResume={flow.ctxCanResume}
        canRun={flow.ctxCanRun}
        canViewMedia={flow.ctxCanViewMedia}
        videoRunLabel={flow.ctxVideoRunLabel}
        onViewMedia={flow.ctxViewMedia}
        onDownloadImage={flow.ctxDownloadImage}
        onRunNode={flow.ctxRunNode}
        onAddBlank={flow.ctxAddBlank}
        onResume={flow.ctxResume}
        onAddTemplate={flow.ctxAddTemplate}
        onUploadImages={flow.openCanvasImageUpload}
        onAiPolish={flow.ctxOpenAiPolish}
        onAiCreateNodes={flow.ctxOpenAiCreateNodes}
        onEditNode={flow.ctxEditNode}
        onUseTemplate={flow.ctxUseTemplate}
        onDeleteTemplate={flow.ctxDeleteTemplate}
        onRename={flow.ctxRename}
        onSaveTemplate={flow.ctxSaveTemplate}
        onDuplicate={flow.ctxDuplicate}
        onDelete={flow.ctxDelete}
        onDeletePort={flow.ctxDeletePort}
        onDeleteEdge={flow.ctxDeleteEdge}
      />
      {flow.mediaPreviewNode && <MediaViewer key={flow.mediaPreviewNode.id} node={flow.mediaPreviewNode} onClose={flow.closeMediaPreview} onEdit={flow.editPreviewedMedia} />}
      <AssetPickerDialog flow={flow} />
      <input id="wfCanvasImages" type="file" accept={CANVAS_MEDIA_ACCEPT} multiple hidden onChange={flow.onCanvasImageInput} />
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
      {flow.inputSourceView && <InputSourcesDialog view={flow.inputSourceView} onClose={flow.closeInputSources} onLocate={flow.locateInputSource} onRestore={flow.restoreSourceInput} restoring={flow.sourceRestoring} />}
      {flow.comparisonNodeId && <VideoComparisonDialog key={flow.wfId + flow.comparisonNodeId} nodes={flow.nodes} edges={flow.comparisonEdges} states={flow.comparisonStates} sourceId={flow.comparisonNodeId} onClose={flow.closeVideoComparison} onPrefer={flow.adoptVideo} />}
      {flow.runCheck && <RunCheckDialog check={flow.runCheck} onClose={flow.closeRunCheck} onRefresh={flow.refreshRunCheck} onRun={flow.runAfterCheck} onLocate={flow.locateRunIssue} running={flow.runStatus === 'running'} />}
      {flow.toast && <FlowToast message={flow.toast} />}
    </div>
  )
}

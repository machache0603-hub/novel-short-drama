import TaskStatePreviewBar from './TaskStatePreviewBar'
import Agent from '../../../components/Agent'
import { previewNoop, preventPreviewAction, previewSelectionTools } from '../logic/taskStatePreview'
import TaskDefaultsDialog from './TaskDefaultsDialog'
import BrowserVideoDialog from './BrowserVideoDialog'
import CanvasVideoDialog from './CanvasVideoDialog'
import CanvasRetryDialog from './CanvasRetryDialog'
import TaskCardFeedbackProvider from './TaskCardFeedbackProvider'
import { CANVAS_MEDIA_ACCEPT } from '../logic/canvasImages'
import type { Theme } from '../../../hooks/useTheme'
import CanvasToolRail from './CanvasToolRail'
import ImageTaskPanel from './ImageTaskPanel'
import ImageMergeDialog from './ImageMergeDialog'
import ImageSubjectDialog from './ImageSubjectDialog'
import AiPromptDialog from './AiPromptDialog'
import AssetPickerDialog from './AssetPickerDialog'
import AttachMentionMenu from './AttachMentionMenu'
import RefPreview from './RefPreview'
import ReferenceImagePreview from './ReferenceImagePreview'
import FlowCanvas from './FlowCanvas'
import FlowContextMenu from './FlowContextMenu'
import InputSourcesDialog from './InputSourcesDialog'
import VideoComparisonDialog from './VideoComparisonDialog'
import RunCheckDialog from './RunCheckDialog'
import FlowToast from './FlowToast'
import CanvasSaveNotice from './CanvasSaveNotice'
import CanvasLeaveDialog from './CanvasLeaveDialog'
import DeleteRunningDialog from './DeleteRunningDialog'
import CanvasBatchDialog from './CanvasBatchDialog'
import FlowTopBar from './FlowTopBar'
import TaskInstrDialog from './TaskInstrDialog'
import ModelSettingsDialog from './ModelSettingsDialog'
import NodeSettingsPanel from './NodeSettingsPanel'
import MediaViewer from './MediaViewer'
import NodeResultsPanel from './NodeResultsPanel'
import { useStoryboardFlow } from '../logic/useStoryboardFlow'
import { useCanvasChrome } from '../logic/useCanvasChrome'
import CanvasCommandPalette from './CanvasCommandPalette'
import WalletPanel from '../../../components/Wallet/components/WalletPanel'
import MediaStorageDialog from '../../../components/MediaStorage/components/MediaStorageDialog'
import styles from '../styles/flow.module.css'
import { DownloadHistoryContext } from '../logic/downloadHistory'

interface Props { initialWorkflowId: string; userId?: number; theme: Theme; onToggleTheme: () => void; onUnavailable: () => void }

export default function StoryboardFlowEditor({ initialWorkflowId, userId, theme, onToggleTheme, onUnavailable }: Props) {
  const flow = useStoryboardFlow(initialWorkflowId, userId, onUnavailable)
  const chrome = useCanvasChrome(flow, theme, onToggleTheme)

  return (
    <TaskCardFeedbackProvider workflowId={flow.wfId}><DownloadHistoryContext value={flow.downloads.history}><div className={styles.page} data-ui-hidden={chrome.uiHidden}>
      <div className={styles.interactive} inert={flow.canvasLeave.phase !== 'idle'||flow.batch.opened}>
      {flow.statePreview ? <TaskStatePreviewBar flow={flow} theme={theme} onToggleTheme={onToggleTheme} /> : <FlowTopBar flow={flow} chrome={chrome} />}
      {flow.browserVideoOpen && <BrowserVideoDialog onClose={flow.closeBrowserVideo} />}
      {flow.canvasVideoOpen && <CanvasVideoDialog onClose={flow.closeCanvasVideo} />}
      {flow.imageSubjectEditor && <ImageSubjectDialog key={flow.imageSubjectEditor.map(node => node.id).join(',')} nodes={flow.imageSubjectEditor} suggestions={flow.imageSubjectSuggestions} onSave={flow.saveImageSubjects} onClose={flow.closeImageSubjectEditor} />}
      {flow.taskDefaultsOpen && <TaskDefaultsDialog key={userId} initialValue={flow.taskDefaultsValue} initialCatalog={flow.taskDefaultsCatalog} onCatalogLoaded={flow.loadedTaskDefaultsCatalog} onLoaded={flow.loadedTaskDefaults} onSaved={flow.savedTaskDefaults} onClose={flow.closeTaskDefaults} />}
      <NodeResultsPanel history={flow.resultHistory} onDownload={flow.downloadResult} downloadBusy={flow.downloads.isBusy} />
      <div className={styles.body}>
        <FlowCanvas
          batch={flow.batch}
          videoHistory={flow.resultHistory.videoNavigation}
          readOnly={flow.statePreview}
          workflowId={flow.wfId}
          searchIndex={flow.canvasSearchIndex}
          loadSearchDetails={flow.loadCanvasSearchDetails}
          uploads={flow.canvasUploadPreviews}
          uploadBusy={flow.canvasImageUploading || flow.canvasUploadBlocked}
          uploadDrag={flow.statePreview ? undefined : flow.canvasUploadDrag}
          onUploadRetry={flow.statePreview ? previewNoop : flow.retryCanvasUpload}
          onUploadCancel={flow.statePreview ? previewNoop : flow.cancelCanvasUpload}
          onUploadDismiss={flow.statePreview ? previewNoop : flow.dismissCanvasUpload}
          onNodeImageAction={flow.statePreview ? previewNoop : flow.onNodeImageAction}
          downloadBusy={flow.downloads.isBusy}
          onNodeImageHistory={flow.statePreview ? previewNoop : flow.onNodeImageHistory}
          onImageDragOver={flow.statePreview ? preventPreviewAction : flow.onCanvasImageDragOver}
          onImageDrop={flow.statePreview ? preventPreviewAction : flow.onCanvasImageDrop}
          loaded={flow.loaded}
          nodeViews={flow.canvasNodeViews}
          groups={flow.canvasGroups}
          selectionCount={flow.selectionCount}
          selectionTools={flow.statePreview ? previewSelectionTools : flow.selectionTools}
          onGroup={flow.statePreview ? previewNoop : flow.createGroup}
          onRenameGroup={flow.statePreview ? previewNoop : flow.renameGroup}
          onToggleGroup={flow.toggleGroup}
          onDissolveGroup={flow.statePreview ? previewNoop : flow.dissolveGroup}
          onGroupMouseDown={flow.statePreview ? preventPreviewAction : flow.onGroupMouseDown}
          onLocate={flow.focusTask}
          edgeViews={flow.edgeViews}
          connecting={flow.connecting}
          setWrapEl={flow.setWrapEl}
          setWorldEl={flow.setWorldEl}
          setGhostEl={flow.setGhostEl}
          setAlignmentEl={flow.setAlignmentEl}
          setMarqueeEl={flow.setMarqueeEl}
          setSelectionEl={flow.setSelectionEl}
          nodeElRef={flow.nodeElRef}
          onImageSize={flow.onImageSize}
          edgeElRef={flow.edgeElRef}
          onCanvasMouseDown={flow.onCanvasMouseDown}
          onNodeMouseDown={flow.statePreview ? flow.selectPreviewNode : flow.onNodeMouseDown}
          onPortMouseDown={flow.statePreview ? preventPreviewAction : flow.onPortMouseDown}
          onPortContextMenu={flow.statePreview ? preventPreviewAction : flow.onPortContextMenu}
          onEdgeClick={flow.onEdgeClick}
          onEdgeContextMenu={flow.onEdgeContextMenu}
          onCanvasContextMenu={flow.statePreview ? preventPreviewAction : flow.onCanvasContextMenu}
          onNodeContextMenu={flow.statePreview ? preventPreviewAction : flow.onNodeContextMenu}
          onNodeSettingsClick={flow.statePreview ? preventPreviewAction : flow.onNodeSettingsClick}
          onNodeDeleteClick={flow.statePreview ? preventPreviewAction : flow.onNodeDeleteClick}
          onNodeDoubleClick={flow.statePreview ? previewNoop : flow.onNodeDoubleClick}
          onNodeRenameStart={flow.statePreview ? previewNoop : flow.startRenameNode}
          onNodeRenameCommit={flow.statePreview ? previewNoop : flow.commitRenameNode}
          onNodeRunClick={flow.statePreview ? preventPreviewAction : flow.onNodeRunClick}
          onNodeResumeClick={flow.statePreview ? preventPreviewAction : flow.onNodeResumeClick}
          onNodeRetryVideo={!flow.statePreview && flow.canRetryVideo ? flow.retryRejectedVideo : undefined}
          onNodeStopVideo={!flow.statePreview && flow.canStopVideo ? flow.stopPausedVideo : undefined}
          zoomIn={flow.zoomIn}
          zoomOut={flow.zoomOut}
          zoomReset={flow.zoomReset}
          searchOpen={chrome.search.open}
          searchToken={chrome.search.token}
          onSearchClose={chrome.search.close}
        />
        {!flow.statePreview && <CanvasToolRail flow={flow} />}
        <TaskInstrDialog flow={flow} />
        <ImageTaskPanel flow={flow} />
        <NodeSettingsPanel flow={flow} setEditorEl={flow.setInputEditorEl} />
      </div>
      <FlowContextMenu
        menu={flow.ctxMenu}
        classification={flow.ctxClassification}
        onGroup={flow.createGroup}
        onMergeImages={flow.mergeContextImages}
        onViewImageVersions={flow.viewContextImageVersions}
        canMergeImages={flow.canMergeImages && !flow.imageMerge.busy}
        templates={flow.templates}
        setMenuEl={flow.setCtxMenuEl}
        onMenuKeyDown={flow.onMenuKeyDown}
        canResume={flow.ctxCanResume}
        canRun={flow.ctxCanRun}
        canViewMedia={flow.ctxCanViewMedia}
        canDownloadMedia={flow.ctxCanDownloadMedia}
        downloadBusy={flow.downloads.isBusy(flow.ctxDownloadAssetId)}
        videoRunLabel={flow.ctxVideoRunLabel}
        onViewMedia={flow.ctxViewMedia}
        onDownloadImage={flow.ctxDownloadImage}
        onRunNode={flow.ctxRunNode}
        onAddBlank={flow.ctxAddBlank}
        imagePresets={flow.imagePresets}
        onAddImagePreset={flow.ctxAddImagePreset}
        onResume={flow.ctxResume}
        onAddTemplate={flow.ctxAddTemplate}
        onUploadImages={flow.openCanvasImageUpload}
        onCreateBatch={flow.batch.enabled ? flow.openCanvasBatch : undefined}
        onAiPolish={flow.ctxOpenAiPolish}
        onAiCreateNodes={flow.ctxOpenAiCreateNodes}
        onEditNode={flow.ctxEditNode}
        onUseTemplate={flow.ctxUseTemplate}
        onDeleteTemplate={flow.ctxDeleteTemplate}
        onRename={flow.ctxRename}
        onSmartRename={flow.ctxSmartRename}
        canSmartRename={flow.ctxCanSmartRename}
        onSaveTemplate={flow.ctxSaveTemplate}
        onDuplicate={flow.ctxDuplicate}
        onDelete={flow.ctxDelete}
        onDeletePort={flow.ctxDeletePort}
        onDeleteEdge={flow.ctxDeleteEdge}
      />
      {flow.mediaPreviewNode && <MediaViewer key={flow.mediaPreviewNode.id} node={flow.mediaPreviewNode} onClose={flow.closeMediaPreview} onEdit={flow.editPreviewedMedia} onDownload={flow.downloadPreviewMedia} downloadBusy={flow.downloads.isBusy} />}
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
      <ReferenceImagePreview workflowId={flow.wfId} nodeId={flow.settingsNodeView?.id} videoNodeId={flow.instrNodeView?.id} />
      <ModelSettingsDialog flow={flow} />
      <AiPromptDialog flow={flow} />
      {flow.inputSourceView && <InputSourcesDialog view={flow.inputSourceView} onClose={flow.closeInputSources} onLocate={flow.locateInputSource} onRestore={flow.restoreSourceInput} restoring={flow.sourceRestoring} />}
      {flow.comparisonNodeId && <VideoComparisonDialog key={flow.wfId + flow.comparisonNodeId} nodes={flow.nodes} edges={flow.comparisonEdges} states={flow.comparisonStates} sourceId={flow.comparisonNodeId} onClose={flow.closeVideoComparison} onPrefer={flow.adoptVideo} onDownload={flow.downloads.start} downloadBusy={flow.downloads.isBusy} />}
      {flow.runCheck && <RunCheckDialog check={flow.runCheck} onClose={flow.closeRunCheck} onRefresh={flow.refreshRunCheck} onRun={flow.runAfterCheck} onLocate={flow.locateRunIssue} running={flow.runCheckRunning} />}
      {flow.canvasRetryChoice.choice && <CanvasRetryDialog ui={flow.canvasRetryChoice} />}
      {flow.imageMerge.opened && <ImageMergeDialog ui={flow.imageMerge} />}
      {flow.toast && <FlowToast message={flow.toast} />}
      {flow.saveFailure && <CanvasSaveNotice message={flow.saveFailure} onDismiss={flow.dismissSaveFailure} onRetry={flow.retrySave} saving={flow.saving} />}
      </div>
      <Agent registration={flow.agentRegistration} />
      {chrome.palette.open && <CanvasCommandPalette ui={chrome.palette} shortcut={chrome.paletteShortcut} />}
      <WalletPanel ui={chrome.wallet} />
      <MediaStorageDialog ui={chrome.media} />
      {flow.batch.opened&&<CanvasBatchDialog ui={flow.batch}/>}
      {flow.canvasLeave.showDialog && <CanvasLeaveDialog flow={flow} />}
      {flow.deleteConfirm && <DeleteRunningDialog flow={flow} />}
    </div></DownloadHistoryContext></TaskCardFeedbackProvider>
  )
}

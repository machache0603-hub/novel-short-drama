import ResultTextEditor from './ResultTextEditor'
import TaskCardFeedbackPortal from './TaskCardFeedbackPortal'
import TaskCardNotice from './TaskCardNotice'
import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import type { useTaskImagePaste } from '../logic/useTaskImagePaste'
import ReferenceAddMenu from './ReferenceAddMenu'
import { useTaskAttachmentFilter, useTaskConnectedReferences } from '../logic/useTaskAttachmentFilter'
import ComposerMediaStrip from './ComposerMediaStrip'
import type { MediaReferenceFilter } from '../logic/useVideoReferenceFilter'
import sourceStyles from '../styles/inputSources.module.css'
import styles from '../styles/taskContentEditor.module.css'
import UpstreamTextStack from './UpstreamTextStack'

interface Props {
  compact?: boolean
  filter?: MediaReferenceFilter
  node: NodeView
  flow: FlowController
  setEditorEl: (el: HTMLDivElement | null) => void
  paste: ReturnType<typeof useTaskImagePaste>
}

export default function TaskContentEditor({ node, flow, setEditorEl, paste, compact = false, filter = 'all' }: Props) {
  const attachments = useTaskAttachmentFilter(flow, filter)
  const connectedReferences = useTaskConnectedReferences(flow, node.id, filter)
  const { onPaste, pastingImages, pasteError } = paste
  if (node.autoOutputFor || node.inputReadOnly) return <ResultTextEditor node={node} flow={flow} compact={compact} />
  return <div className={`${styles.content} ${styles.taskScroll} ${compact ? styles.compact : ''}`} data-task-content="true" data-scroll="true">
    <UpstreamTextStack node={node} flow={flow} compact={compact} />
    {connectedReferences.length > 0 && <ComposerMediaStrip items={connectedReferences} disabled={node.inputReadOnly || node.inputLoading} disconnectDisabled={!flow.canDisconnectReferences} preserveCaret={flow.preserveInputSelection} onInsert={(assetId) => flow.insertConnectedImageRef(node.id, assetId)} onRemove={(assetId) => flow.removeAttachment(node.id, assetId)} onDisconnect={(sourceId) => flow.disconnectReference(node.id, sourceId)} />}
    {compact && <div className={styles.addRow}>{attachments.map(item => <div className={styles.compactAttachment} key={item.assetId} data-reference-preview={item.kind === 'img' ? item.thumb : undefined} data-preview-name={item.name}><button disabled={node.inputReadOnly || node.inputLoading} onMouseDown={flow.preserveInputSelection} title={item.name} aria-label={`插入引用 ${item.name}`} onClick={() => flow.insertAttachRef(node.id, item.name, 'input')}>{item.thumb ? <img src={item.thumb} alt="" /> : <span>{item.name}</span>}</button><button className={styles.compactRemove} aria-label={`移除附件 ${item.name}`} onClick={() => flow.removeAttachment(node.id, item.assetId)}>×</button></div>)}<ReferenceAddMenu flow={flow} nodeId={node.id} onUpload={() => flow.pickAttachFilesFor(node.id)} onAsset={() => flow.openAssetPickerFor(node.id)} /></div>}
    <div className={styles.heading}><h3>输入</h3>{node.inputReadOnly && <span>来自上游输出</span>}<button className={sourceStyles.sourceButton} onClick={() => flow.openInputSources(node.id)}>输入来源 / 差异</button></div>
    <div
      className={`${styles.editor} ${styles.richText}`} contentEditable={!node.inputLoading} suppressContentEditableWarning spellCheck={false}
      role="textbox" aria-multiline="true" aria-label="任务输入内容" aria-busy={node.inputLoading} data-placeholder="输入内容，支持 @ 引用附件…"
      ref={setEditorEl} onInput={flow.onInputEditorInput} onBlur={flow.flushEditorDrafts} onKeyDown={flow.onMentionKeyDown}
      onPaste={onPaste} onDrop={flow.onRefEditorDrop} onMouseOver={flow.onRefHover} onMouseOut={flow.onRefHoverEnd}
    />
    {!node.inputReadOnly && <div className={styles.editorTools}><button onMouseDown={flow.preserveInputSelection} onClick={flow.stripInputBlankLines}>去除空行</button>{(node.role === 'work' || node.role === 'universal') && <button onClick={() => flow.openAiCreateNodesFor(node.id)}>AI 创建任务块</button>}<span>支持粘贴图片 · @ 引用</span></div>}
    <TaskCardFeedbackPortal nodeId={node.id}>{pasteError ? <TaskCardNotice label="参考素材处理失败" message={pasteError} tone="error" priority={2} /> : pastingImages ? <TaskCardNotice label="正在上传素材" /> : null}</TaskCardFeedbackPortal>
    <div className={styles.attachHeading}><h4>{node.role === 'image' ? '图片' : '附件'}</h4><span>{node.attachments.length} 个</span></div>
    {!compact && node.attachments.length > 0 && <div className={styles.attachments}>{attachments.map((item) => <div className={styles.attachment} key={item.assetId} data-reference-preview={item.kind === 'img' ? item.thumb : undefined} data-preview-name={item.name}>
      <button className={styles.attachPick} disabled={node.inputReadOnly || node.inputLoading} onMouseDown={flow.preserveInputSelection} aria-label={`插入引用 ${item.name}`} onClick={() => flow.insertAttachRef(node.id, item.name, 'input')}>
        {item.thumb && <img src={item.thumb} alt="" loading="lazy" />}<span>{item.name}</span>
      </button>
      <button className={styles.remove} aria-label={`移除附件 ${item.name}`} onClick={() => flow.removeAttachment(node.id, item.assetId)}>×</button>
    </div>)}</div>}
    <div className={styles.attachActions}><button onClick={() => flow.pickAttachFilesFor(node.id, node.role === 'image' ? 'image/*' : undefined)}>＋ 上传{node.role === 'image' ? '图片' : '附件'}</button><button onClick={() => flow.openAssetPickerFor(node.id, node.role === 'image' ? 'img' : undefined)}>从资产库选择</button></div>
  </div>
}

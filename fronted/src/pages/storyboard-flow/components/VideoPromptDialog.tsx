import FormatInputButton from './FormatInputButton'
import ReferenceMatchButton from './ReferenceMatchButton'
import { useVideoComposer } from '../logic/useVideoComposer'
import { composerReferenceSources } from '../logic/composerReferenceSources'
import VideoSubmitAction from './VideoSubmitAction'
import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import { useVideoReferenceFilter } from '../logic/useVideoReferenceFilter'
import { useVideoEditor } from '../logic/useVideoEditor'
import VideoInputComposer from './VideoInputComposer'
import VideoPromptCount from './VideoPromptCount'
import TaskCardFeedbackPortal from './TaskCardFeedbackPortal'
import TaskCardNotice from './TaskCardNotice'
import { useVideoReferences } from '../logic/useVideoReferences'
import { useVideoSubmission } from '../logic/useVideoSubmission'
import { useMediaCanvasEditor } from '../logic/useMediaCanvasEditor'
import VideoParameterSelect from './VideoParameterSelect'
import FlowSelect from './FlowSelect'
import VideoSizeOptions from './VideoSizeOptions'
import VideoDurationOptions from './VideoDurationOptions'
import { ExpandEditorIcon } from './MediaEditorIcons'
import styles from '../styles/mediaCanvasEditor.module.css'

interface Props { flow: FlowController; node: NodeView }

export default function VideoPromptDialog({ flow, node }: Props) {
  const { filter, filters, selectFilter, resetFilter } = useVideoReferenceFilter()
  const { view } = useVideoEditor(node, flow.videoModels, true)
  const { onPanelClick, setPanelEl, expanded, toggleExpanded, onKeyDown } = useMediaCanvasEditor(node.id, flow.closeInstrDialog, flow.flushEditorDrafts)
  const references = useVideoReferences(node, flow, expanded ? filter : 'all')
  const { referenceError, canSwitchToReference, switchToReference } = references
  const composer = useVideoComposer(node, references.refs, flow.updateInput, flow.uploadVideoReferences, flow.restoreVideoInput, references.attachments, composerReferenceSources(flow, node.id))
  const submission = useVideoSubmission(node, view, flow, composer, referenceError)
  return <>{expanded && <div className={styles.backdrop} onClick={toggleExpanded} aria-hidden="true" />}<section ref={setPanelEl} className={`${styles.dock} ${styles.videoDock}`} onClick={onPanelClick} data-expanded={expanded} data-agent-launcher-avoid="" role={expanded ? 'dialog' : 'region'} aria-modal={expanded || undefined} aria-label="视频任务编辑器" onKeyDown={onKeyDown}>
    <div className={styles.tools}><button aria-label={expanded ? '收起视频输入框' : '展开视频输入框'} aria-expanded={expanded} onClick={() => { resetFilter(); toggleExpanded() }}><ExpandEditorIcon /></button></div>
    {expanded && <nav className={styles.mediaTabs} aria-label="素材分类">{filters.map(item => <button key={item.value} aria-pressed={filter === item.value} onClick={() => selectFilter(item.value)}>{item.label}</button>)}</nav>}
    <div className={styles.content} data-scroll="true">
      <VideoInputComposer composer={composer} references={references} node={node} flow={flow} compact expanded={expanded} mediaFilter={expanded ? filter : 'all'} />
    </div>
    <TaskCardFeedbackPortal nodeId={node.id}>{submission.cardMessage && <TaskCardNotice label={submission.statusLabel || '请检查视频任务'} message={submission.cardMessage} tone={submission.noticeKind} actionLabel={canSwitchToReference ? '切换全能参考' : undefined} actionDisabled={!submission.canChangeMode} onAction={switchToReference} />}</TaskCardFeedbackPortal>
    {expanded && <VideoPromptCount value={composer.value} promptMax={view.mode?.promptMax} loading={composer.loading || composer.restoring} metas={composer.referenceMetas} />}
    <footer className={styles.bottom} data-editor-toolbar data-scroll="true" aria-label="视频任务工具栏">
      <div className={styles.model}><FlowSelect canvas aria-label="视频模型" kind="model" value={view.modelValue} options={view.modelChoices} onChange={value => flow.updateVideoModelRef(node.id, value)} /></div>
      <div className={styles.parameters} role="group" aria-label="视频基本参数">
        <details className={styles.sizeMenu}><summary aria-label="视频尺寸选项">{node.video.aspectRatio || '默认'} · {node.video.resolution || '默认'}</summary><VideoSizeOptions node={node} flow={flow} view={view} /></details>
        <VideoParameterSelect canvas align="center" label="视频模式" aria-label="视频生成模式" value={view.modeValue} options={view.modeChoices} onChange={value => flow.setVideoMode(node.id, value)} />
        <VideoDurationOptions node={node} flow={flow} view={view} />
      </div>
      <div className={styles.promptTools} role="group" aria-label="提示词工具">
        <button className={styles.referenceButton} aria-label="引用参考" title="输入 @ 引用参考" disabled={composer.readOnly || composer.loading || composer.restoring || composer.pastingImages} onMouseDown={composer.preserveCaret} onClick={composer.openReferences}>@</button>
        <ReferenceMatchButton flow={flow} nodeId={node.id} disabled={!references.mediaAllowed || composer.readOnly || composer.loading || composer.restoring || composer.pastingImages} />
        <FormatInputButton inline onFormat={composer.formatInput} disabled={composer.readOnly || composer.loading || composer.restoring || composer.pastingImages} />
      </div>
      <span className={styles.spacer} />
      <VideoSubmitAction state={submission} usage={node.usage} onSend={() => flow.rerunOnlyNode(node.id)} />
    </footer>
  </section></>
}

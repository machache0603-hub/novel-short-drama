import FormatInputButton from './FormatInputButton'
import { useVideoComposer } from '../logic/useVideoComposer'
import TaskUsage from './TaskUsage'
import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import { useVideoReferenceFilter } from '../logic/useVideoReferenceFilter'
import { useVideoEditor } from '../logic/useVideoEditor'
import VideoInputComposer from './VideoInputComposer'
import { useVideoReferences } from '../logic/useVideoReferences'
import { useMediaCanvasEditor } from '../logic/useMediaCanvasEditor'
import VideoParameterSelect from './VideoParameterSelect'
import FlowSelect from './FlowSelect'
import VideoSizeOptions from './VideoSizeOptions'
import VideoDurationOptions from './VideoDurationOptions'
import { ExpandEditorIcon, GenerateArrowIcon } from './MediaEditorIcons'
import styles from '../styles/mediaCanvasEditor.module.css'

interface Props { flow: FlowController; node: NodeView }

export default function VideoPromptDialog({ flow, node }: Props) {
  const { filter, filters, selectFilter, resetFilter } = useVideoReferenceFilter()
  const { view } = useVideoEditor(node, flow.videoModels, true)
  const { onPanelClick, setPanelEl, expanded, toggleExpanded, onKeyDown } = useMediaCanvasEditor(node.id, flow.closeInstrDialog, flow.flushEditorDrafts)
  const references = useVideoReferences(node, flow, expanded ? filter : 'all')
  const { referenceError, canSwitchToReference, switchToReference } = references
  const composer = useVideoComposer(node, references.refs, flow.updateInput, flow.uploadVideoReferences, flow.restoreVideoInput, references.attachments)
  return <>{expanded && <div className={styles.backdrop} onClick={toggleExpanded} aria-hidden="true" />}<section ref={setPanelEl} className={styles.dock} onClick={onPanelClick} data-expanded={expanded} role={expanded ? 'dialog' : 'region'} aria-modal={expanded || undefined} aria-label="视频任务编辑器" onKeyDown={onKeyDown}>
    <div className={styles.tools}><button aria-label={expanded ? '收起视频输入框' : '展开视频输入框'} aria-expanded={expanded} onClick={() => { resetFilter(); toggleExpanded() }}><ExpandEditorIcon /></button></div>
    {expanded && <nav className={styles.mediaTabs} aria-label="素材分类">{filters.map(item => <button key={item.value} aria-pressed={filter === item.value} onClick={() => selectFilter(item.value)}>{item.label}</button>)}</nav>}
    <div className={styles.content} data-scroll="true">
      <VideoInputComposer composer={composer} references={references} node={node} flow={flow} compact expanded={expanded} mediaFilter={expanded ? filter : 'all'} />

      {(view.parameterError || referenceError || node.error) && <p className={styles.error} role="alert">{view.parameterError || referenceError || node.error}{canSwitchToReference && <button className={styles.fixReference} disabled={node.runDisabled || flow.saving || flow.referenceUploading} onClick={switchToReference}>切换全能参考</button>}</p>}
    </div>

    <footer className={styles.bottom}>
      <div className={styles.model}><FlowSelect canvas aria-label="视频模型" kind="model" value={view.modelValue} options={view.modelChoices} onChange={value => flow.updateVideoModelRef(node.id, value)} /></div>
      <div className={styles.parameters} role="group" aria-label="视频基本参数">
        <details className={styles.sizeMenu}><summary aria-label="视频尺寸选项">{node.video.aspectRatio || '默认'} · {node.video.resolution || '默认'}</summary><VideoSizeOptions node={node} flow={flow} view={view} /></details>
        <VideoParameterSelect canvas align="center" label="视频模式" aria-label="视频生成模式" value={view.modeValue} options={view.modeChoices} onChange={value => flow.setVideoMode(node.id, value)} />
        <VideoDurationOptions node={node} flow={flow} view={view} />
      </div>
      <span className={styles.referenceSpace} data-reference-slot />
      <FormatInputButton inline onFormat={composer.formatInput} disabled={node.inputReadOnly || composer.loading || composer.restoring || composer.pastingImages} />
      <span className={styles.spacer} />
      <TaskUsage usage={node.usage} /><button className={styles.send} aria-label={view.generationLabel} disabled={!view.canGenerate || flow.saving || flow.referenceUploading || !!referenceError} title={referenceError || view.generationHint} onClick={() => flow.rerunOnlyNode(node.id)}><GenerateArrowIcon /></button>
    </footer>
  </section></>
}

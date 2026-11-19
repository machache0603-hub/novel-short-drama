import { useTaskFormatting } from '../logic/useTaskFormatting'
import FormatInputButton from './FormatInputButton'
import ReferenceMatchButton from './ReferenceMatchButton'
import { useTaskImagePaste } from '../logic/useTaskImagePaste'
import TaskUsage from './TaskUsage'
import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import { useMediaCanvasEditor } from '../logic/useMediaCanvasEditor'
import { useVideoReferenceFilter } from '../logic/useVideoReferenceFilter'
import TaskContentEditor from './TaskContentEditor'
import FlowSelect from './FlowSelect'
import { ExpandEditorIcon, GenerateArrowIcon } from './MediaEditorIcons'
import styles from '../styles/mediaCanvasEditor.module.css'

interface Props { flow: FlowController; setEditorEl: (el: HTMLDivElement | null) => void }
function TaskCanvasEditor({ flow, node, setEditorEl }: Props & { node: NodeView }) {
  const { onPanelClick, setPanelEl, expanded, toggleExpanded, onKeyDown } = useMediaCanvasEditor(node.id, flow.closeNodeSettings, flow.flushEditorDrafts)
  const { filter, filters, selectFilter } = useVideoReferenceFilter()
  const formatting = useTaskFormatting(node, flow)
  const paste = useTaskImagePaste(node, flow.uploadTaskImages, flow.updateInput, flow.onRefEditorPaste)
  return <>{expanded && <div className={styles.backdrop} onClick={toggleExpanded} aria-hidden="true" />}<aside ref={setPanelEl} className={styles.dock} data-expanded={expanded} data-agent-launcher-avoid="" role={expanded ? 'dialog' : 'region'} aria-modal={expanded || undefined} aria-label={`编辑任务 ${node.title}`} onClick={onPanelClick} onKeyDown={onKeyDown}>
    <div className={styles.tools}><button aria-label={expanded ? '收起任务输入框' : '展开任务输入框'} aria-expanded={expanded} onClick={toggleExpanded}><ExpandEditorIcon /></button></div>
    {expanded && <nav className={styles.mediaTabs} aria-label="素材分类">{filters.map(item => <button key={item.value} aria-pressed={filter === item.value} onClick={() => selectFilter(item.value)}>{item.label}</button>)}</nav>}
    <TaskContentEditor node={node} flow={flow} setEditorEl={setEditorEl} paste={paste} compact filter={expanded ? filter : 'all'} />

    <footer className={`${styles.bottom} ${styles.taskBottom}`} data-editor-toolbar data-scroll="true" aria-label="文字任务工具栏">
      {!node.io ? <div className={styles.model}><FlowSelect canvas aria-label="执行模型" kind="task-model" value={node.modelRef} options={flow.settingsModelChoices} onChange={value => flow.updateModel(node.id, value)} /></div> : <span className={styles.status}>{node.autoOutputFor ? '上游结果 · 可编辑' : node.role === 'input' ? '输入任务 · 透传文本' : '输出任务 · 汇聚结果'}</span>}
      {!node.io && <button className={styles.instructionButton} onClick={() => flow.openInstrDialog(node.id)}>指令</button>}
      <div className={styles.promptTools} role="group" aria-label="提示词工具">
        {!node.autoOutputFor && !node.inputReadOnly && <ReferenceMatchButton flow={flow} nodeId={node.id} disabled={node.inputLoading || paste.pastingImages} />}
        <FormatInputButton inline onFormat={formatting.format} disabled={node.inputLoading || paste.pastingImages} />
      </div>
      <span className={styles.spacer} />
      {!node.autoOutputFor && <><TaskUsage usage={node.usage} /><button className={styles.send} aria-label="运行当前任务" title="运行当前任务及已有连线下游，不运行未连接的任务" disabled={node.runDisabled || flow.saving} onClick={() => flow.runNodeBranch(node.id)}><GenerateArrowIcon /></button></>}
    </footer>
  </aside></>
}
export default function NodeSettingsPanel({ flow, setEditorEl }: Props) {
  return flow.settingsNodeView && flow.settingsNodeView.role !== 'video' && flow.settingsNodeView.role !== 'image' ? <TaskCanvasEditor key={`${flow.wfId}-${flow.settingsNodeView.id}`} flow={flow} node={flow.settingsNodeView} setEditorEl={setEditorEl} /> : null
}

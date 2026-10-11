import FormatInputButton from './FormatInputButton'
import TaskUsage from './TaskUsage'
import type { FlowController } from '../logic/useStoryboardFlow'
import type { FlowNode } from '../logic/types'
import { useImageTaskPanel } from '../logic/useImageTaskPanel'
import { useMediaCanvasEditor } from '../logic/useMediaCanvasEditor'
import VideoParameterSelect from './VideoParameterSelect'
import FlowSelect from './FlowSelect'
import VideoMentionMenu from './VideoMentionMenu'
import inputStyles from '../styles/videoReferences.module.css'
import ComposerMediaStrip from './ComposerMediaStrip'
import ReferenceAddMenu from './ReferenceAddMenu'
import { ExpandEditorIcon, GenerateArrowIcon } from './MediaEditorIcons'
import styles from '../styles/mediaCanvasEditor.module.css'

interface Props { flow: FlowController }
interface EditorProps extends Props { node: FlowNode }

function ImageEditor({ flow, node }: EditorProps) {
  const ui = useImageTaskPanel(flow, node)
  const { setUploadEl } = ui
  const { setEditorEl } = ui.composer
  const { onPanelClick, setPanelEl, expanded, toggleExpanded, onKeyDown } = useMediaCanvasEditor(node.id, flow.closeNodeSettings, flow.flushEditorDrafts)
  return <>{expanded && <div className={styles.backdrop} onClick={toggleExpanded} aria-hidden="true" />}<aside ref={setPanelEl} className={`${styles.dock} ${styles.imageDock}`} onClick={onPanelClick} data-expanded={expanded} role={expanded ? 'dialog' : 'region'} aria-modal={expanded || undefined} aria-label="图片任务编辑器" onKeyDown={onKeyDown} onPaste={ui.onPaste}>
    <div className={styles.tools}><button aria-label={expanded ? '收起图片输入框' : '展开图片输入框'} aria-expanded={expanded} onClick={toggleExpanded}><ExpandEditorIcon /></button></div>
    {expanded && <nav className={styles.mediaTabs} aria-label="素材分类"><button aria-pressed="true">图片</button></nav>}
    <div className={styles.content} data-scroll="true" onDragOver={ui.onDragOver} onDrop={ui.onDrop}>
      <ComposerMediaStrip items={ui.inputReferences} disabled={ui.disabled} preserveCaret={ui.composer.preserveCaret} onInsert={ui.composer.insertMedia} onRemove={ui.removeReference}>
        <input hidden ref={setUploadEl} type="file" aria-label="上传当前图片" accept="image/png,image/jpeg,image/webp,image/gif" disabled={ui.disabled} onChange={e => ui.onFiles(e)} />
        <ReferenceAddMenu flow={flow} nodeId={node.id} disabled={ui.disabled} label="添加图片" onUpload={ui.pickUpload} onAsset={ui.pickAsset} />
      </ComposerMediaStrip>
      <div className={`${inputStyles.composer} ${inputStyles.compact} ${styles.imagePrompt}`}>
        <div ref={setEditorEl} className={inputStyles.editor} role="textbox" aria-label="任务输入内容" aria-multiline="true" aria-readonly={ui.disabled} aria-controls={ui.composer.mention ? ui.composer.menuId : undefined} aria-activedescendant={ui.composer.activeId} contentEditable={!ui.disabled} suppressContentEditableWarning spellCheck={false} data-placeholder="描述你想生成的图片，输入 @ 引用参考图…" dangerouslySetInnerHTML={ui.composer.initialMarkup} onInput={ui.composer.onInput} onKeyDown={ui.composer.onKeyDown} onBlur={ui.composer.commit} onPaste={ui.composer.onPaste} />
      </div>
      {ui.composer.mention && <VideoMentionMenu items={ui.composer.candidates} menuId={ui.composer.menuId} activeId={ui.composer.activeId} activeIndex={ui.composer.activeIndex} preserveCaret={ui.composer.preserveCaret} onPick={ui.composer.pickMention} onHover={ui.composer.highlightMention} />}
      <button className={styles.referenceTrigger} aria-label="引用参考" title="输入 @ 引用参考" disabled={ui.disabled} onMouseDown={ui.composer.preserveCaret} onClick={ui.composer.openReferences}>@</button>
      {ui.generating && <p className={styles.status} role="status">图片生成中，完成后将保存到当前块历史…</p>}
      {ui.busy && <p className={styles.status} role="status">上传中…</p>}

      {ui.historyOpen && <section className={styles.history} aria-label="图片历史">{ui.versions.map(version => <button key={version.id} className={styles.version} aria-pressed={version.selected} aria-label={`采用历史图片 ${version.attachment.name}`} title={`${version.attachment.name} · ${version.time}`} disabled={ui.disabled} onClick={() => ui.choose(version.id)}><img src={version.url} alt={version.attachment.name} /><span>{version.selected ? '✓ 当前' : version.label}</span><span>{version.attachment.name}</span></button>)}{!ui.versions.length && <p className={styles.status}>添加图片后，历史会保存在这里。</p>}</section>}

    </div>
      {ui.error && node.imageGeneration?.status !== 'failed' && <p className={styles.error} role="alert">{ui.error}</p>}

    <footer className={styles.bottom}><div className={styles.model}><FlowSelect canvas kind="task-model" aria-label="生图模型" value={node.model} options={ui.modelOptions} onChange={ui.setModel} disabled={ui.disabled} /></div><VideoParameterSelect canvas align="center" label="图片比例" aria-label="图片比例" value={node.image?.aspectRatio || '1:1'} options={ui.ratios} onChange={ui.setRatio} disabled={ui.disabled} /><VideoParameterSelect canvas align="center" label="图片分辨率" aria-label="图片分辨率" value={node.image?.resolution || '1K'} options={ui.resolutions} onChange={ui.setResolution} disabled={ui.disabled} /><VideoParameterSelect canvas align="center" label="图片质量" aria-label="图片质量" value={node.image?.quality || 'standard'} options={ui.qualities} onChange={ui.setQuality} disabled={ui.disabled} /><span className={styles.referenceSpace} data-reference-slot /><FormatInputButton inline onFormat={ui.composer.formatInput} disabled={ui.disabled || ui.composer.pastingImages} /><span className={styles.spacer} /><TaskUsage usage={node.imageGeneration?.usage} /><button className={styles.send} aria-label={ui.current ? '再次生成' : '生成图片'} disabled={!ui.canGenerate} title={ui.generating ? '图片生成中' : '生成图片并保留历史'} onClick={ui.generate}><GenerateArrowIcon /></button></footer>
  </aside></>
}
export default function ImageTaskPanel({ flow }: Props) {
  return flow.imageEditorNode && !flow.imageEditorNode.imageDisplayOnly ? <ImageEditor key={`${flow.wfId}-${flow.imageEditorNode.id}`} flow={flow} node={flow.imageEditorNode} /> : null
}

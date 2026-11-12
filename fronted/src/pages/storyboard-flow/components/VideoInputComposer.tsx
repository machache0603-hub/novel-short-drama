import VideoMentionMenu from './VideoMentionMenu'
import TaskCardFeedbackPortal from './TaskCardFeedbackPortal'
import TaskCardNotice from './TaskCardNotice'
import type { FlowController } from '../logic/useStoryboardFlow'
import type { MediaReferenceFilter } from '../logic/useVideoReferenceFilter'
import ComposerMediaStrip from './ComposerMediaStrip'
import VideoFilteredReferences from './VideoFilteredReferences'
import type { NodeView } from '../logic/types'
import type { useVideoComposer } from '../logic/useVideoComposer'
import type { useVideoReferences } from '../logic/useVideoReferences'
import { FlowIcon, IconPlus } from './FlowIcons'
import ReferenceAddMenu from './ReferenceAddMenu'
import VideoFramePicker from './VideoFramePicker'
import VideoReferenceStack from './VideoReferenceStack'
import sourceStyles from '../styles/inputSources.module.css'
import styles from '../styles/videoReferences.module.css'

interface Props { composer: ReturnType<typeof useVideoComposer>; references: ReturnType<typeof useVideoReferences>; flow: FlowController; node: NodeView; compact?: boolean; expanded?: boolean; mediaFilter?: MediaReferenceFilter }
export default function VideoInputComposer({ flow, node, composer, references, compact = false, expanded = false, mediaFilter = 'all' }: Props) {
  const { refs, mode, limits, mediaItems, mediaAllowed, mediaNotice, uploadAccept, uploadHint, videoAccept, mediaHint } = references
  const { insertMedia, dragging, onDragOver, onDragLeave, onDrop, setEditorEl, value, initialMarkup, onInput, onKeyDown, onEditorBlur, onEditorFocus, onPaste, pastingImages, mention, menuId, activeId, preserveCaret, insert, setFileEl, onFiles, pick, error, dirty, loading, restoring, restoreInput } = composer
  return <section className={`${styles.composer} ${compact ? styles.compact : ""}`} data-dragging={dragging} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop} aria-label="视频输入与参考图">
    <div className={styles.referenceArea} data-empty={refs.length === 0} hidden={!compact && mediaFilter !== 'all' && mediaFilter !== 'img'}>
    {compact && (mode?.id === 'frames' || mode?.id === 'first') && <VideoFramePicker node={node} flow={flow} />}
    {compact && mode?.id !== 'frames' && mode?.id !== 'first' && <ComposerMediaStrip items={mediaItems} preserveCaret={preserveCaret} onInsert={insertMedia} onRemove={(assetId) => flow.removeAttachment(node.id, assetId)} onDisconnect={(sourceId) => flow.disconnectReference(node.id, sourceId)} disconnectDisabled={!flow.canDisconnectReferences} disabled={composer.readOnly || loading || restoring}><ReferenceAddMenu flow={flow} nodeId={node.id} hint={uploadHint} disabled={!mediaAllowed || flow.referenceUploading} onUpload={() => flow.pickAttachFilesFor(node.id, uploadAccept)} onAsset={() => flow.openAssetPickerFor(node.id)} /></ComposerMediaStrip>}
    <div className={styles.toolbar}><h4>参考图 <span>{refs.length} / {limits.count}</span></h4><input className={styles.fileInput} type="file" aria-label="上传参考图文件" ref={setFileEl} accept="image/jpeg,image/png,image/webp" multiple onChange={onFiles} /><button disabled={!mediaAllowed || flow.referenceUploading} onClick={pick}><IconPlus />{flow.referenceUploading ? '上传中…' : '上传参考图'}</button><button disabled={!mediaAllowed || flow.referenceUploading} onClick={() => flow.openAssetPickerFor(node.id, 'img')}><FlowIcon name="image" />从资产库选择</button></div>
    {!compact && (refs.length > 0 ? <div className={styles.referencePreview}><VideoReferenceStack refs={refs} readOnly={composer.readOnly || loading || restoring} preserveCaret={preserveCaret} onInsert={insert} onMove={(assetId, direction) => flow.moveVideoReference(node.id, assetId, direction)} onRemove={(assetId) => flow.removeAttachment(node.id, assetId)} onDisconnect={(sourceId) => flow.disconnectReference(node.id, sourceId)} disconnectDisabled={!flow.canDisconnectReferences} /></div> : !compact && <button className={styles.emptyReferences} onClick={pick} disabled={!mediaAllowed || flow.referenceUploading} aria-label="上传参考图，也可拖入或粘贴参考图" title={`点击上传或拖入图片，支持 JPG、PNG、WebP，每张最多 ${limits.bytes / 1024 / 1024}MB`}>{compact ? <IconPlus /> : <FlowIcon name="image" />}<strong>添加图片</strong></button>)}
    <p className={styles.note} role={pastingImages ? 'status' : undefined}>{!mediaAllowed ? mediaNotice : pastingImages ? '正在上传粘贴的图片…' : '支持拖入图片；在输入框粘贴图片会自动插入引用。'}{mode?.id === 'omni' ? ` 支持 ${mode.imageMax} 张图片${mode.videoMax ? `、${mode.videoMax} 段视频` : ''}${mode.audioMax ? `、${mode.audioMax} 段音频` : ''}。` : ''}</p>
    {error && <TaskCardFeedbackPortal nodeId={node.id}><TaskCardNotice label="参考素材处理失败" message={error} tone="error" priority={2} /></TaskCardFeedbackPortal>}
    </div>
    {expanded && mediaFilter === 'text' && <VideoFilteredReferences node={node} flow={flow} filter={mediaFilter} />}
    {mode?.videoMax || mode?.audioMax ? <div className={styles.toolbar}>{mode.videoMax ? <><button disabled={flow.referenceUploading} onClick={() => flow.pickAttachFilesFor(node.id, videoAccept)}>上传参考视频</button><button disabled={flow.referenceUploading} onClick={() => flow.openAssetPickerFor(node.id, 'video')}>选择参考视频</button></> : null}{mode.audioMax ? <><button disabled={flow.referenceUploading} onClick={() => flow.pickAttachFilesFor(node.id, 'audio/mpeg,audio/wav')}>上传参考音频</button><button disabled={flow.referenceUploading} onClick={() => flow.openAssetPickerFor(node.id, 'audio')}>选择参考音频</button></> : null}<span>{mediaHint}</span></div> : null}
    <div className={styles.heading}><h3><FlowIcon name="input" />输入</h3><div className={styles.inputSource}><button className={sourceStyles.sourceButton} onClick={() => flow.openInputSources(node.id)}>输入来源 / 差异</button><span className={styles.sourceBadge}>{node.inputOverridden || (node.hasUpstreamInput && dirty) ? '当前视频自定义' : node.hasUpstreamInput ? '来自上游 · 可编辑' : '输入 @ 引用文件'}</span>{node.hasUpstreamInput && (node.inputOverridden || dirty) && <button type="button" className={styles.restoreInput} onMouseDown={preserveCaret} onClick={restoreInput} disabled={restoring || loading || pastingImages}>{restoring ? '恢复中…' : '恢复上游输入'}</button>}</div></div>
    <div ref={setEditorEl} className={styles.editor} role="textbox" aria-multiline="true" aria-label="任务输入内容" aria-describedby="video-input-scope" aria-readonly={composer.readOnly} aria-disabled={loading || restoring} aria-busy={loading} aria-controls={mention ? menuId : undefined} aria-activedescendant={activeId} contentEditable={!composer.readOnly && !loading && !restoring} suppressContentEditableWarning spellCheck={false} tabIndex={0} data-autofocus data-placeholder={loading ? '加载上游输入…' : !mediaAllowed ? '输入文字，描述你想生成的视频' : (mode?.id === 'frames' || mode?.id === 'first') ? '输入文字，描述你想创作的画面内容、运动方式等。' : '上传参考图、输入文字或 @ 主体，描述你想生成的视频'} dangerouslySetInnerHTML={initialMarkup} onInput={onInput} onKeyDown={onKeyDown} onBlur={onEditorBlur} onFocus={onEditorFocus} onPaste={onPaste} />
    {mention && !composer.readOnly && <VideoMentionMenu composer={composer} />}
    <div className={styles.editorFoot}><span id="video-input-scope">修改仅用于当前视频，不影响上游或其他任务。</span><span>{value.length} 字</span></div>

  </section>
}

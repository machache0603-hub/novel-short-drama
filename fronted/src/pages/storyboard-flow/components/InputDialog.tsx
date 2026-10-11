import type { FlowController } from '../logic/useStoryboardFlow'
import { useTaskImagePaste } from '../logic/useTaskImagePaste'
import UpstreamTextStack from './UpstreamTextStack'
import styles from '../styles/inputDialog.module.css'

interface InputDialogProps {
  flow: FlowController
  setEditorEl: (el: HTMLDivElement | null) => void
}

export default function InputDialog({ flow, setEditorEl }: InputDialogProps) {
  const node = flow.inputNode
  const inputView = flow.inputNodeView
  const { onPaste, pastingImages, pasteError } = useTaskImagePaste(inputView, flow.uploadTaskImages, flow.updateInput, flow.onRefEditorPaste)
  if (!node || node.role === 'input') return null
  const isVideo = node.role === 'video'
  return (
    <div
      className={styles.overlay}
      onMouseDown={flow.onOverlayMouseDown}
      onClick={flow.onInputOverlayClick}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label={isVideo ? '视频提示词' : '任务输入'}>
        <div className={styles.head}>
          <span className={styles.mark}>
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 8h7M7 4.5 10.5 8 7 11.5" />
              <path d="M13.5 3v10" />
            </svg>
          </span>
          <h4>输入 · {node.title}</h4>
          <button className={styles.close} aria-label="关闭" onClick={flow.closeInputDialog}>
            ✕
          </button>
        </div>

        {inputView && <UpstreamTextStack node={inputView} flow={flow} />}
        {inputView?.inputReadOnly ? <textarea className={styles.text} aria-label="任务输入内容" value="" readOnly disabled={inputView.inputLoading} onPaste={onPaste} placeholder={inputView.inputLoading ? '加载中…' : inputView.hasUpstreamInput ? '上游输入已显示在上方，可打开来源查看全文' : ''} /> : <div
          className={`${styles.text} ${styles.richText}`}
          contentEditable={!inputView?.inputLoading}
          spellCheck={false}
          role="textbox"
          aria-multiline="true"
          aria-label={isVideo ? '视频提示词内容' : '任务输入内容'}
          data-placeholder="输入内容…"
          ref={setEditorEl}
          onInput={flow.onInputEditorInput}
          onBlur={flow.flushEditorDrafts}
          onKeyDown={flow.onMentionKeyDown}
          onPaste={onPaste}
		  onDrop={flow.onRefEditorDrop}
          onMouseOver={flow.onRefHover}
          onMouseOut={flow.onRefHoverEnd}
        />}

        {pastingImages && <p className={styles.pasteStatus} role="status">正在上传粘贴的图片…</p>}
        {pasteError && <p className={styles.pasteError} role="alert">{pasteError}</p>}
        {!inputView?.inputReadOnly && flow.inputAttachViews.length > 0 && (
          <div className={styles.attachList}>
            {flow.inputAttachViews.map((a) =>
              a.thumb ? (
                <span key={a.assetId} className={styles.attachThumb} title={`${a.name} · 点击插入引用`}>
                  <button
                    className={styles.thumbPick}
                    aria-label={`插入引用 ${a.name}`}
                    onClick={() => flow.insertAttachRef(node.id, a.name, 'input')}
                  >
                    <img src={a.thumb} alt={a.name} loading="lazy" />
                  </button>
                  <button
                    className={styles.thumbRemove}
                    aria-label={`移除附件 ${a.name}`}
                    onClick={() => flow.removeAttachment(node.id, a.assetId)}
                  >
                    ✕
                  </button>
                </span>
              ) : (
                <span key={a.assetId} className={styles.attachChip} title={`${a.name}(${a.kind})· 点击插入引用`}>
                  <button
                    className={styles.chipPick}
                    onClick={() => flow.insertAttachRef(node.id, a.name, 'input')}
                  >
                    {a.name}
                  </button>
                  <button
                    className={styles.chipRemove}
                    aria-label={`移除附件 ${a.name}`}
                    onClick={() => flow.removeAttachment(node.id, a.assetId)}
                  >
                    ✕
                  </button>
                </span>
              ),
            )}
          </div>
        )}

        <div className={styles.btns}>
          {!inputView?.inputReadOnly && <><button className={styles.btn} onClick={flow.pickAttachFiles}>
            + 上传附件
          </button>
          <button className={styles.btn} onClick={flow.openAssetPicker}>
            + 资产库
          </button>
          <button className={styles.btn} title="删除内容里所有空行(只含空白的行)" onClick={flow.stripInputBlankLines}>
            去除空行
          </button></>}
          {!inputView?.inputReadOnly && (node.role === 'work' || node.role === 'universal') && <button className={styles.btn} onClick={() => flow.openAiCreateNodesFor(node.id)}>
            AI 创建任务块
          </button>}
          <span className={styles.note}>{inputView?.inputContent.length ?? 0} 字</span>
          <span className={styles.flex} />
          <button className={`${styles.btn} ${styles.primary}`} onClick={flow.confirmInput}>
            {inputView?.inputReadOnly ? '完成' : '确认并保存'}
          </button>
        </div>
      </div>
    </div>
  )
}

import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/inputDialog.module.css'

interface InputDialogProps {
  flow: FlowController
  setEditorEl: (el: HTMLDivElement | null) => void
}

export default function InputDialog({ flow, setEditorEl }: InputDialogProps) {
  const node = flow.inputNode
  const inputView = flow.inputNodeView
  if (!node) return null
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
          <h4>{isVideo ? '上游提示词' : '输入'} · {node.title}</h4>
          <button className={styles.close} aria-label="关闭" onClick={flow.closeInputDialog}>
            ✕
          </button>
        </div>

        <p className={styles.desc}>
          {isVideo
            ? '来自上游任务的提示词已在下方展开;直接编辑将覆盖为自定义提示词。本任务自己的提示词在任务编辑器面板填写,运行时拼在这段内容之前。'
            : node.io
              ? '这里的内容是流程的起点,运行时原样传给全部下游任务。'
              : '已展开当前任务的实际输入,包括上游输出;直接编辑后会改为自定义输入。'}
          <br />
          {isVideo ? '提示词来源' : '输入来源'}:{inputView?.inputSourceText ?? (isVideo ? '暂无内容' : '暂无输入')}
        </p>

        <div
          className={`${styles.text} ${styles.richText}`}
          contentEditable
          spellCheck={false}
          role="textbox"
          aria-multiline="true"
          aria-label={isVideo ? '视频提示词内容' : '任务输入内容'}
          data-placeholder={
            isVideo
              ? '留空则自动使用上游任务的输出;直接编辑即为自定义提示词;输入 @ 可引用参考图'
              : node.io
                ? '在这里粘贴小说全文等输入内容,输入 @ 可引用附件…'
                : '输入文本,留空则使用上一任务的输出;输入 @ 可引用附件'
          }
          ref={setEditorEl}
          onInput={flow.onInputEditorInput}
          onKeyDown={flow.onMentionKeyDown}
          onPaste={flow.onRefEditorPaste}
		  onDrop={flow.onRefEditorDrop}
          onMouseOver={flow.onRefHover}
          onMouseOut={flow.onRefHoverEnd}
        />

        {flow.inputAttachViews.length > 0 && (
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
          <button className={styles.btn} onClick={flow.pickAttachFiles}>
            + 上传附件
          </button>
          <button className={styles.btn} onClick={flow.openAssetPicker}>
            + 资产库
          </button>
          <button className={styles.btn} title="删除内容里所有空行(只含空白的行)" onClick={flow.stripInputBlankLines}>
            去除空行
          </button>
          <span className={styles.note}>共 {inputView?.inputContent.length ?? 0} 字 · 随「保存 / 运行」一并保存</span>
          <span className={styles.flex} />
          <button className={`${styles.btn} ${styles.primary}`} onClick={flow.confirmInput}>
            确认并保存
          </button>
        </div>
      </div>
    </div>
  )
}

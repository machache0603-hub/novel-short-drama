import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/taskInstr.module.css'

interface TaskInstrDialogProps {
  flow: FlowController
  setEditorEl: (el: HTMLDivElement | null) => void
  setPromptEl: (el: HTMLDivElement | null) => void
}

export default function TaskInstrDialog({ flow, setEditorEl, setPromptEl }: TaskInstrDialogProps) {
  const node = flow.instrNode
  const inputView = flow.instrNodeView
  if (!node) return null
  const isVideo = node.role === 'video'
  return (
    <div
      className={styles.overlay}
      onMouseDown={flow.onOverlayMouseDown}
      onClick={flow.onInstrOverlayClick}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label={isVideo ? '视频提示词' : '任务指令'}>
        <div className={styles.head}>
          <span className={styles.mark}>
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 2.5h8A1.5 1.5 0 0 1 13.5 4v9.5l-2.5-1.5-3 1.5-3-1.5-2.5 1.5V4A1.5 1.5 0 0 1 4 2.5z" />
              <path d="M5.5 6h5M5.5 8.5h3.5" />
            </svg>
          </span>
          <h4>{isVideo ? '提示词' : '任务指令'} · {node.title}</h4>
          <button className={styles.close} aria-label="关闭" onClick={flow.closeInstrDialog}>
            ✕
          </button>
        </div>

        {isVideo ? (
          <p className={styles.desc}>
            视频生成提示词 = <b>指令(可选)→ 本任务提示词 → 上游提示词</b>。
            上游任务的输出就是上游提示词(单击视频块可查看和编辑);本任务提示词在下方填写,运行时拼在它之前。
            输入 @ 可引用上游图片块的图片作参考图。
          </p>
        ) : (
          <p className={styles.desc}>
            指令<b>只对「{node.title}」这一个任务</b>生效,用来约定该任务的角色定位与输出要求,
            运行时自动附加在本任务提示词之前(任务指令 → 提示词 → 共享记忆池)。
            各任务的指令与提示词互相独立,任务之间只共享记忆池。
          </p>
        )}

        <section className={styles.inputPanel} aria-label={isVideo ? '上游提示词内容' : '当前任务输入'}>
          <div className={styles.inputHead}>
            <b>{isVideo ? '上游提示词' : '当前输入'}</b>
            <span>{inputView?.inputSourceText ?? '暂无输入来源'}</span>
          </div>
          <div className={styles.inputBody}>
            {inputView?.inputContent || (isVideo ? '暂无上游提示词;连线上游任务后,其输出自动填入' : '暂无输入内容')}
          </div>
        </section>

        <div
          className={`${styles.text} ${styles.richText}`}
          contentEditable
          spellCheck={false}
          role="textbox"
          aria-multiline="true"
          aria-label="任务指令内容"
          data-placeholder={
            isVideo
              ? '指令(可选):整体风格与约束,如「电影感、暖色调、镜头缓慢推近」…'
              : '例如:你是资深分镜师;输出使用简体中文;输入 @ 可引用附件…'
          }
          ref={setEditorEl}
          onInput={flow.onInstrEditorInput}
          onKeyDown={flow.onMentionKeyDown}
          onPaste={flow.onRefEditorPaste}
		  onDrop={flow.onRefEditorDrop}
          onMouseOver={flow.onRefHover}
          onMouseOut={flow.onRefHoverEnd}
        />

        <div className={styles.fieldLabel}>
          {isVideo ? '本任务提示词' : '提示词'}
          <small>
            {isVideo
              ? '本任务的画面/运镜要求,运行时拼在上游提示词之前;留空则直接使用上游提示词;输入 @ 可引用参考图'
              : node.instr.trim()
                ? '本任务要做什么(和卡片上的提示词是同一份);支持 @ 引用附件'
                : node.instructions.trim()
                  ? '当前提示词为空,运行时仍会使用上方任务指令;可在此补充具体任务'
                  : '本任务要做什么;支持 @ 引用附件'}
          </small>
        </div>
        <div
          className={`${styles.text} ${styles.richText} ${styles.promptBox}`}
          contentEditable
          spellCheck={false}
          role="textbox"
          aria-multiline="true"
          aria-label="任务提示词"
          data-placeholder={
            isVideo ? '本任务的提示词(画面/运镜要求),拼在上游提示词之前;输入 @ 可引用参考图' : '该任务要做什么…输入 @ 可引用附件'
          }
          ref={setPromptEl}
          onInput={flow.onPromptEditorInput}
          onKeyDown={flow.onMentionKeyDown}
          onPaste={flow.onRefEditorPaste}
		  onDrop={flow.onRefEditorDrop}
          onMouseOver={flow.onRefHover}
          onMouseOut={flow.onRefHoverEnd}
        />

        <div className={styles.attachHead}>
          附件
          <small>
            输入 @ 或点附件插入 {'{{附件:名称}}'} 引用,运行时替换为内容;未引用的文本附件自动全文注入输入,图片交给支持视觉的模型
          </small>
        </div>
        <div className={styles.attachList}>
          {flow.instrAttachViews.length === 0 ? (
            <span className={styles.attachEmpty}>还没有附件</span>
          ) : (
            flow.instrAttachViews.map((a) =>
              a.thumb ? (
                <span key={a.assetId} className={styles.attachThumb} title={`${a.name} · 点击插入引用`}>
                  <button
                    className={styles.thumbPick}
                    aria-label={`插入引用 ${a.name}`}
                    onClick={() => flow.insertAttachRef(node.id, a.name, 'instructions')}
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
                    onClick={() => flow.insertAttachRef(node.id, a.name, 'instructions')}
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
            )
          )}
        </div>
        <div className={styles.attachBtns}>
          <button className={styles.btn} onClick={flow.pickAttachFiles}>
            上传文件
          </button>
          <button className={styles.btn} onClick={flow.openAssetPicker}>
            从资产库选择
          </button>
        </div>

        <div className={styles.btns}>
          <span className={styles.note}>随「保存 / 运行工作流」一并保存</span>
          <span className={styles.flex} />
          <button className={`${styles.btn} ${styles.primary}`} onClick={flow.closeInstrDialog}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}

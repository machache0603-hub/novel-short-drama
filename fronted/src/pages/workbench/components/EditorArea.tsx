import type {
  ClipboardEvent as ReactClipboardEvent,
	DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react'
import type { SlashItem } from '../logic/editorChrome'
import { blockActions, placePopup, selectionActions } from '../logic/popupPosition'
import styles from '../styles/editorArea.module.css'

interface EditorAreaProps {
  hasActive: boolean
  codeMode: boolean
  lineNums: boolean
  setEditorEl: (el: HTMLDivElement | null) => void
  setGutterEl: (el: HTMLDivElement | null) => void
  setMilesEl: (el: HTMLDivElement | null) => void
  setScrollerEl: (el: HTMLDivElement | null) => void
  onEditorInput: () => void
  onEditorPaste: (e: ReactClipboardEvent<HTMLDivElement>) => void
	onEditorDrop: (e: ReactDragEvent<HTMLDivElement>) => void
  onEditorClick: (e: ReactMouseEvent) => void
  onEditorKeyDown: (e: ReactKeyboardEvent) => void
  onEditorKeyUp: (e: ReactKeyboardEvent) => void
  onEditorMouseUp: () => void
  onCanvasMouseMove: (e: ReactMouseEvent) => void
  onCanvasMouseLeave: () => void
  onCanvasScroll: () => void
  onGutterPlus: () => void
  onGutterMenu: () => void
  slashMenu: { x: number; y: number; active: number } | null
  slashItems: SlashItem[]
  onSlashPick: (index: number) => void
  onSlashHover: (index: number) => void
  selBar: { x: number; y: number } | null
  onSelAction: (cmd: string) => void
  blockMenu: { x: number; y: number } | null
  onBlockAction: (act: string) => void
}

export default function EditorArea({
  hasActive,
  codeMode,
  lineNums,
  setEditorEl,
  setGutterEl,
  setMilesEl,
  setScrollerEl,
  onEditorInput,
  onEditorPaste,
	onEditorDrop,
  onEditorClick,
  onEditorKeyDown,
  onEditorKeyUp,
  onEditorMouseUp,
  onCanvasMouseMove,
  onCanvasMouseLeave,
  onCanvasScroll,
  onGutterPlus,
  onGutterMenu,
  slashMenu,
  slashItems,
  onSlashPick,
  onSlashHover,
  selBar,
  onSelAction,
  blockMenu,
  onBlockAction,
}: EditorAreaProps) {
  return (
    <div
      className={styles.scroller}
      ref={setScrollerEl}
      onMouseMove={onCanvasMouseMove}
      onMouseLeave={onCanvasMouseLeave}
      onScroll={onCanvasScroll}
    >
      {!hasActive ? (
        <div className={styles.empty}>
          <p>从左侧打开或新建一个文件,开始写作。</p>
          <small>
            输入 <kbd>/</kbd> 唤起插入菜单,选中文字弹出浮动工具条;
            <br />
            本地目录仅在浏览器内读写,服务器目录保存到后端工作区。
          </small>
        </div>
      ) : (
        <div className={styles.sheet}>
          <div
            ref={setEditorEl}
            className={`${styles.editor} ${codeMode ? styles.codeMode : ''} ${lineNums ? styles.lineNums : ''}`}
            contentEditable
            spellCheck={false}
            aria-label="正文编辑区"
            onInput={onEditorInput}
            onPaste={onEditorPaste}
			onDrop={onEditorDrop}
            onClick={onEditorClick}
            onKeyDown={onEditorKeyDown}
            onKeyUp={onEditorKeyUp}
            onMouseUp={onEditorMouseUp}
          />
          {/* 右侧千字刻度层:刻度由 hook 直接写 DOM,不参与 React 渲染 */}
          <div ref={setMilesEl} className={styles.miles} aria-hidden="true" />
        </div>
      )}

      {/* 悬浮块手柄:位置由 hook 直接写 DOM,不参与 React 渲染 */}
      <div ref={setGutterEl} className={styles.gutter} data-editor-pop="true">
        <button
          className={styles.gutterBtn}
          title="在下方插入(唤起 / 菜单)"
          aria-label="在下方插入块"
          onClick={onGutterPlus}
        >
          +
        </button>
        <button
          className={styles.gutterBtn}
          title="块操作(转换 / 移动 / 删除)"
          aria-label="块操作菜单"
          onClick={onGutterMenu}
        >
          ⋮⋮
        </button>
      </div>

      {slashMenu && slashItems.length > 0 && (
        <div ref={(element) => placePopup(element, slashMenu)} className={styles.slashMenu} data-editor-pop="true">
          <div className={styles.slashHead}>插入</div>
          {slashItems.map((it, i) => (
            <button
              key={it.kind}
              className={`${styles.slashItem} ${i === slashMenu.active ? styles.slashActive : ''}`}
              onMouseEnter={() => onSlashHover(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSlashPick(i)}
            >
              <b>{it.label}</b>
              <small>{it.hint}</small>
            </button>
          ))}
        </div>
      )}

      {selBar && (
        <div
          className={styles.selBar}
          ref={(element) => placePopup(element, selBar)}
          data-editor-pop="true"
          onMouseDown={(e) => e.preventDefault()}
        >
          {selectionActions.map((a) => (
            <button
              key={a.cmd}
              className={styles.selBtn}
              title={a.title}
              onClick={() => onSelAction(a.cmd)}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}

      {blockMenu && (
        <div ref={(element) => placePopup(element, blockMenu)} className={styles.blockMenu} data-editor-pop="true">
          {blockActions.map((a) => (
            <button
              key={a.act}
              className={`${styles.blockItem} ${a.act === 'delete' ? styles.blockDanger : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onBlockAction(a.act)}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

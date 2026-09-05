import type { BlockTag } from '../logic/commands'
import type { WorkbenchController } from '../logic/useWorkbench'
import {
  IconBraces,
  IconHighlight,
  IconHr,
  IconImage,
  IconLineNums,
  IconLink,
  IconMark,
  IconOl,
  IconRedo,
  IconTodo,
  IconUl,
  IconUndo,
} from './Icons'
import styles from '../styles/toolbar.module.css'

interface ToolbarProps {
  wb: WorkbenchController
}

export default function Toolbar({ wb }: ToolbarProps) {
  return (
    <div
      className={styles.bar}
      role="toolbar"
      aria-label="格式工具栏"
      onMouseDown={wb.keepToolbarFocus}
    >
      <button
        className={styles.btn}
        title="撤销"
        disabled={!wb.canEdit}
        onClick={() => wb.runInline('undo')}
      >
        <IconUndo />
      </button>
      <button
        className={styles.btn}
        title="重做"
        disabled={!wb.canEdit}
        onClick={() => wb.runInline('redo')}
      >
        <IconRedo />
      </button>
      <span className={styles.sep} />
      <select
        className={styles.blockSel}
        aria-label="段落样式"
        disabled={!wb.canEdit || wb.activeIsCode}
        value={wb.blockValue}
        onChange={(e) => wb.onBlockChange(e.target.value as BlockTag)}
      >
        <option value="p">正文</option>
        <option value="h1">标题 1</option>
        <option value="h2">标题 2</option>
        <option value="h3">标题 3</option>
        <option value="blockquote">引用</option>
      </select>
      <span className={styles.sep} />
      <button
        className={styles.btn}
        title="加粗"
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={() => wb.runInline('bold')}
      >
        <span className={styles.g}>B</span>
      </button>
      <button
        className={styles.btn}
        title="斜体"
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={() => wb.runInline('italic')}
      >
        <span className={`${styles.g} ${styles.gi}`}>I</span>
      </button>
      <button
        className={styles.btn}
        title="下划线"
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={() => wb.runInline('underline')}
      >
        <span className={`${styles.g} ${styles.gu}`}>U</span>
      </button>
      <button
        className={styles.btn}
        title="删除线"
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={() => wb.runInline('strikeThrough')}
      >
        <span className={`${styles.g} ${styles.gs}`}>S</span>
      </button>
      <span className={styles.sep} />
      <button
        className={styles.btn}
        title="无序列表"
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={() => wb.runInline('insertUnorderedList')}
      >
        <IconUl />
      </button>
      <button
        className={styles.btn}
        title="有序列表"
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={() => wb.runInline('insertOrderedList')}
      >
        <IconOl />
      </button>
      <button className={styles.btn} title="待办列表" disabled={!wb.canEdit || wb.activeIsCode} onClick={wb.insertTodo}>
        <IconTodo />
      </button>
      <span className={styles.sep} />
      <button className={styles.btn} title="插入链接" disabled={!wb.canEdit || wb.activeIsCode} onClick={wb.insertLink}>
        <IconLink />
      </button>
      <button className={styles.btn} title="插入图片" disabled={!wb.canEdit || wb.activeIsCode} onClick={wb.insertImage}>
        <IconImage />
      </button>
      <button
        className={styles.btn}
        title="分割线"
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={() => wb.runInline('insertHorizontalRule')}
      >
        <IconHr />
      </button>
      <span className={styles.sep} />
      <button
        className={`${styles.btn} ${wb.markInActive ? styles.on : ''}`}
        title="标记这一段(Ctrl+M)· 全文只保留一个标记,打在新位置,旧的就消失"
        aria-pressed={wb.markInActive}
        disabled={!wb.canEdit || wb.activeIsCode}
        onClick={wb.toggleMark}
      >
        <IconMark />
      </button>
      <button
        className={`${styles.btn} ${wb.hlRules.some((r) => r.enabled) ? styles.on : ''}`}
        title="字词高亮:为人物、地点等设定底色"
        onClick={wb.openHlDialog}
      >
        <IconHighlight />
      </button>
      <button
        className={`${styles.btn} ${wb.lineNums ? styles.on : ''}`}
        title="显示/隐藏行号"
        aria-pressed={wb.lineNums}
        onClick={wb.toggleLineNums}
      >
        <IconLineNums />
      </button>
      <button
        className={styles.btn}
        title="格式化 JSON(整理缩进)"
        disabled={!wb.activeIsCode}
        onClick={wb.formatJsonNow}
      >
        <IconBraces />
      </button>
      <button
        className={styles.btn}
        title="一键去除所有空行(Ctrl+Z 可撤销)"
        disabled={!wb.canEdit}
        onClick={wb.stripBlankLinesNow}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M2.5 4h11M2.5 8h6M2.5 12h11M11 6.5l3 3M14 6.5l-3 3" />
        </svg>
      </button>
    </div>
  )
}

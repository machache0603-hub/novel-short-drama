import type { CanvasPaletteState } from '../logic/useCanvasChrome'
import { useCommandPalette } from '../logic/useCommandPalette'
import CanvasCommandIcon from './CanvasCommandIcon'
import styles from '../styles/commandPalette.module.css'

interface Props { ui: CanvasPaletteState; shortcut: string }

// Ctrl / ⌘ + K 打开的画布命令窗口，集中原右上角的全部操作。
export default function CanvasCommandPalette({ ui, shortcut }: Props) {
  const p = useCommandPalette(ui)
  return <div className={styles.backdrop} onMouseDown={p.onBackdrop} onContextMenu={event => event.stopPropagation()}>
    <section className={styles.palette} role="dialog" aria-modal="true" aria-label="画布命令" data-command-palette="true" onKeyDown={p.onEscapeKey}>
      {p.renaming ? <div className={styles.field}>
        <CanvasCommandIcon name="rename" className={styles.fieldIcon} />
        <input key="rename" autoFocus aria-label="画布名称" placeholder="输入画布名称" maxLength={80} value={p.renameValue} onChange={event => p.setRenameValue(event.target.value)} onKeyDown={p.onKeyDown} onFocus={event => event.currentTarget.select()} />
        <kbd>Enter</kbd>
      </div> : <div className={styles.field}>
        <CanvasCommandIcon name="search" className={styles.fieldIcon} />
        <input key="query" autoFocus role="combobox" aria-expanded="true" aria-controls="canvas-command-list" aria-autocomplete="list" aria-activedescendant={p.current >= 0 ? p.optionId(p.current) : undefined} aria-label="搜索画布操作" placeholder="输入要执行的操作，如“整理”“余额”…" value={p.query} onChange={event => p.setQuery(event.target.value)} onKeyDown={p.onKeyDown} />
        <kbd>Esc</kbd>
      </div>}
      {p.renaming ? <p className={styles.renameTip}>名称会自动保存，其他画布不受影响。</p> : <div id="canvas-command-list" className={styles.list} role="listbox" aria-label="画布操作" onMouseDown={event => event.preventDefault()}>
        {p.sections.map(section => <div key={section.group} className={styles.section} role="group" aria-label={section.group}>
          <div className={styles.groupLabel} aria-hidden="true">{section.group}</div>
          {section.items.map(({ command, index }) => <div key={command.id} id={p.optionId(index)} className={styles.option} role="option" aria-label={command.label} aria-selected={index === p.current} aria-disabled={command.disabled || undefined} data-tone={command.tone} onMouseMove={() => p.setActive(index)} onClick={() => p.run(index)}>
            <span className={styles.icon}><CanvasCommandIcon name={command.icon} /></span>
            <span className={styles.label}>{command.label}</span>
            {command.hint && <span className={styles.hint}>{command.hint}</span>}
          </div>)}
        </div>)}
        {!p.total && <p className={styles.empty}>没有匹配的操作，换个说法试试</p>}
      </div>}
      <footer className={styles.footer}>
        {p.renaming ? <span><kbd>Enter</kbd> 保存 <kbd>Esc</kbd> 返回</span> : <span><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Enter</kbd> 执行 <kbd>Esc</kbd> 关闭</span>}
        <span><kbd>{shortcut}</kbd> 随时打开</span>
      </footer>
    </section>
  </div>
}

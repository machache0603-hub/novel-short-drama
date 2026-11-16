import type { ChangeEvent, KeyboardEvent, MouseEvent, SyntheticEvent } from 'react'
import Icon from '../../../components/Icon'
import type { PaletteEntry } from '../logic/navModel'
import { paletteOptionId } from '../logic/useCommandPalette'
import styles from '../styles/commandPalette.module.css'

interface Props {
  query: string
  results: PaletteEntry[]
  activeIndex: number
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
  onInputKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  onChoose: (entry: PaletteEntry) => void
  onHover: (index: number) => void
  onCancel: (event: SyntheticEvent<HTMLDialogElement>) => void
  onBackdropClick: (event: MouseEvent<HTMLDialogElement>) => void
  setDialogEl: (el: HTMLDialogElement | null) => void
}

export default function CommandPalette({ query, results, activeIndex, onChange, onInputKeyDown, onChoose, onHover, onCancel, onBackdropClick, setDialogEl }: Props) {
  return (
    <dialog ref={setDialogEl} data-palette className={styles.palette} aria-label="快速跳转页面" onCancel={onCancel} onClick={onBackdropClick}>
      <div className={styles.inputRow}>
        <Icon name="search" size={17} />
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-autocomplete="list"
          aria-activedescendant={results.length ? paletteOptionId(activeIndex) : undefined}
          aria-label="搜索页面"
          placeholder="输入页面名称，例如：兑换码、模型价格、Cookie"
          value={query}
          onChange={onChange}
          onKeyDown={onInputKeyDown}
          autoComplete="off"
          spellCheck={false}
        />
        <span className={styles.esc} aria-hidden="true">Esc</span>
      </div>
      <ul id="palette-list" role="listbox" aria-label="页面" className={styles.list}>
        {results.map((entry, index) => (
          <li
            key={entry.key}
            id={paletteOptionId(index)}
            role="option"
            aria-selected={index === activeIndex}
            className={styles.option}
            onMouseMove={() => onHover(index)}
            onClick={() => onChoose(entry)}
          >
            <Icon name={entry.icon} size={16} className={styles.optionIcon} />
            <span className={styles.optionLabel}>{entry.label}</span>
            <small>{entry.detail}</small>
          </li>
        ))}
      </ul>
      {results.length === 0 && <p className={styles.empty} role="status">没有匹配的页面，换个关键词试试。</p>}
      <footer className={styles.foot} aria-hidden="true"><span>↑ ↓ 选择</span><span>Enter 打开</span><span>Esc 关闭</span></footer>
    </dialog>
  )
}

import type { RouteModelOption } from '../logic/modelOptions'
import { useRouteModelSelect } from '../logic/useRouteModelSelect'
import styles from '../styles/routeModelSelect.module.css'

interface Props {
  value: string
  options: RouteModelOption[]
  disabled: boolean
  placeholder: string
  onChange: (value: string) => void
}

export default function RouteModelSelect({ value, options, disabled, placeholder, onChange }: Props) {
  const { id, open, selected, activeId, items, setRootEl, onBlur, toggle, onKeyDown, preserveFocus, highlight, choose } = useRouteModelSelect(value, options, onChange)
  return <div className={styles.control} ref={setRootEl} onBlur={onBlur}>
    <button type="button" className={styles.trigger} role="combobox" aria-label="指定模型" aria-expanded={open} aria-haspopup="listbox" aria-controls={id} aria-activedescendant={activeId} disabled={disabled} onClick={toggle} onKeyDown={onKeyDown}>
      <span className={styles.name}>{selected?.label || value || placeholder}</span>
      {selected && <span className={styles.price} title={selected.priceTitle}>{selected.price}</span>}
      <span aria-hidden="true" className={styles.arrow}>⌄</span>
    </button>
    {open && !disabled && <div className={styles.menu} id={id} role="listbox" aria-label="指定模型选项">
      {items.map(item => <button type="button" key={item.value} id={item.id} className={styles.option} role="option" tabIndex={-1} aria-selected={item.selected} data-active={item.active} onMouseDown={preserveFocus} onPointerMove={() => highlight(item.index)} onClick={() => choose(item.index)}>
        <span className={styles.name}>{item.label}</span>
        <span className={styles.price} title={item.priceTitle}>{item.price}</span>
        <span className={styles.check} aria-hidden="true">{item.selected ? '✓' : ''}</span>
      </button>)}
    </div>}
  </div>
}

import { useVideoParameterSelect } from '../logic/useVideoParameterSelect'
import type { FlowSelectOption } from '../logic/flowSelect'
import styles from '../styles/flowSelect.module.css'

interface Props {
  'aria-label': string
  value: string
  options: FlowSelectOption[]
  onChange: (value: string) => void
  kind: 'workflow' | 'model' | 'task-model'
  canvas?: boolean
  disabled?: boolean
}

export default function FlowSelect({ 'aria-label': ariaLabel, value, options, onChange, kind, canvas = false, disabled = false }: Props) {
  const { id, open, phase, side, activeId, setRootEl, onKeyDown, onBlur, preserveFocus, finishAnimation, toggle, choose, highlight, selectedOption, selectedIcon, label, isDefault, invalid, items } = useVideoParameterSelect(value, options, onChange, canvas, disabled)
  return <div className={styles.control} data-kind={kind} data-canvas={canvas} data-open={open} data-state={phase} data-side={side} ref={setRootEl} onBlur={onBlur}>
    <button className={styles.trigger} type="button" role="combobox" aria-label={ariaLabel} aria-description={selectedOption?.description} aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-activedescendant={activeId} aria-invalid={!disabled && !isDefault && invalid || undefined} data-placeholder={isDefault} disabled={disabled} onClick={toggle} onKeyDown={onKeyDown} title={selectedOption?.description ? `${label} · ${selectedOption.description}` : label}>
      <span className={styles.icon} aria-hidden="true"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">{kind === 'workflow' ? <><rect x="2.5" y="2.5" width="5" height="5" rx="1.3" /><rect x="12.5" y="12.5" width="5" height="5" rx="1.3" /><path d="M7.5 5H13a2 2 0 0 1 2 2v5.5M5 7.5V13a2 2 0 0 0 2 2h5.5" /></> : kind === 'task-model' ? <><rect x="5" y="5" width="10" height="10" rx="2.5" /><rect x="8" y="8" width="4" height="4" rx="1" /><path d="M8 2.5V5m4-2.5V5M8 15v2.5m4-2.5v2.5M2.5 8H5m-2.5 4H5m10-4h2.5M15 12h2.5" /></> : <><rect x="2.5" y="5" width="10" height="10" rx="2.2" /><path d="m12.5 8 5-2v8l-5-2" /></>}</svg></span>
      {selectedIcon && <span className={styles.routeIcon} aria-hidden="true">{selectedIcon}</span>}
      <span className={styles.value}>{label || '选择工作流'}</span>
      {selectedOption?.badge && <span className={styles.badge}>{selectedOption.badge}</span>}
    </button>
    <div id={id} className={styles.menu} role="listbox" aria-label={`${ariaLabel}选项`} hidden={phase === 'closed'} inert={!open} aria-hidden={!open} onAnimationEnd={finishAnimation}>
      {canvas && <div className={styles.menuHeading}>选择模型：{label}</div>}
      {items.map((item) => <button key={item.value} id={item.id} type="button" className={styles.option} role="option" tabIndex={-1} aria-selected={item.selected} aria-disabled={item.disabled || undefined} disabled={item.disabled} data-active={item.active} data-action={item.action || undefined} data-badge={item.badge} data-placeholder={!item.value || undefined} onMouseDown={preserveFocus} onPointerMove={() => highlight(item.index)} onClick={() => choose(item.index)} title={item.description ? `${item.label} · ${item.description}` : item.label}>
        {canvas && !item.action && <span className={styles.modelIcon} aria-hidden="true">{item.icon ? item.icon : item.iconUrl ? <img src={item.iconUrl} alt="" /> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="5" y="5" width="14" height="14" rx="4" /><path d="M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3" /></svg>}</span>}
        {item.action && <svg className={styles.plus} width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>}
        <span className={styles.optionText}><span>{item.label}</span>{item.description && <small>{item.description}</small>}</span>
        {item.priceLabel && <span className={styles.price} title={item.priceTitle}>{item.priceLabel}</span>}
        <svg className={styles.check} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3.5 8 3 3 6-6" /></svg>
      </button>)}
    </div>
  </div>
}

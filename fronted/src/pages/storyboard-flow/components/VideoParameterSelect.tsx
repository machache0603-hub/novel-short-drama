import { useVideoParameterSelect } from '../logic/useVideoParameterSelect'
import type { VideoParameterOption } from '../logic/useVideoParameterSelect'
import styles from '../styles/videoParameterSelect.module.css'

interface Props {
  label: string
  'aria-label': string
  value: string | number
  options: VideoParameterOption[]
  onChange: (value: string) => void
  defaultHint?: string
  align: 'start' | 'center' | 'end'
  canvas?: boolean
  disabled?: boolean
  className?: string
}

export default function VideoParameterSelect({ label, 'aria-label': ariaLabel, value, options, onChange, defaultHint, align, canvas = false, disabled = false, className }: Props) {
  const { id, open, phase, side, activeId, setRootEl, onKeyDown, onBlur, preserveFocus, finishAnimation, toggle, choose, highlight, label: displayLabel, isDefault, invalid, items } = useVideoParameterSelect(value, options, onChange, canvas, disabled)
  return <div className={`${styles.control}${className ? ` ${className}` : ''}`} data-canvas={canvas} data-field={label} data-open={open} data-state={phase} data-align={align} data-side={side} ref={setRootEl} onBlur={onBlur}>
    <button className={styles.trigger} type="button" role="combobox" aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-activedescendant={activeId} aria-invalid={!disabled && invalid || undefined} data-default={isDefault} disabled={disabled} onClick={toggle} onKeyDown={onKeyDown} title={isDefault ? defaultHint : displayLabel}>
      <span className={styles.value}>{displayLabel}</span>
    </button>
    <div id={id} className={styles.menu} role="listbox" aria-label={`${label}选项`} hidden={phase === 'closed'} inert={!open} aria-hidden={!open} onAnimationEnd={finishAnimation}>
      {items.map((item) => <button key={item.value} id={item.id} type="button" className={styles.option} role="option" tabIndex={-1} aria-selected={item.selected} aria-disabled={item.disabled || undefined} disabled={item.disabled} data-active={item.active} onMouseDown={preserveFocus} onPointerMove={() => highlight(item.index)} onClick={() => choose(item.index)} title={item.label}><span>{item.label}</span><svg className={styles.check} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3.5 8 3 3 6-6" /></svg></button>)}
    </div>
  </div>
}

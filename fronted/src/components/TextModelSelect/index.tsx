import { groupOptions } from './logic/groupOptions'

interface Props {
  id?: string
  label: string
  className?: string
  value: string
  /** group 存在时按分组显示（optgroup），顺序沿用 options 中首次出现的顺序。 */
  options: readonly { ref: string; name: string; group?: string }[]
  onChange: (value: string) => void
  disabled?: boolean
  placeholder?: string
  placeholderValue?: string
  placeholderDisabled?: boolean
}

export default function TextModelSelect({ id, label, className, value, options, onChange, disabled, placeholder, placeholderValue = '', placeholderDisabled }: Props) {
  return <select id={id} aria-label={label} className={className} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    {placeholder && <option value={placeholderValue} disabled={placeholderDisabled}>{placeholder}</option>}
    {groupOptions(options).map(group => group.label
      ? <optgroup key={group.label} label={group.label}>{group.items.map(model => <option key={model.ref} value={model.ref}>{model.name}</option>)}</optgroup>
      : group.items.map(model => <option key={model.ref} value={model.ref}>{model.name}</option>))}
  </select>
}

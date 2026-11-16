interface Props {
  id?: string
  label: string
  className?: string
  value: string
  options: readonly { ref: string; name: string }[]
  onChange: (value: string) => void
  disabled?: boolean
  placeholder?: string
  placeholderValue?: string
  placeholderDisabled?: boolean
}

export default function TextModelSelect({ id, label, className, value, options, onChange, disabled, placeholder, placeholderValue = '', placeholderDisabled }: Props) {
  return <select id={id} aria-label={label} className={className} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    {placeholder && <option value={placeholderValue} disabled={placeholderDisabled}>{placeholder}</option>}
    {options.map(model => <option key={model.ref} value={model.ref}>{model.name}</option>)}
  </select>
}

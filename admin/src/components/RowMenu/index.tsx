import Icon from '../Icon'
import { useRowMenu } from './logic/useRowMenu'
import styles from './styles/rowMenu.module.css'

export interface RowMenuItem {
  label: string
  onSelect: () => void
  disabled?: boolean
  title?: string
  danger?: boolean
}

interface Props {
  // 按钮的无障碍名称，例如「更多操作：张三」。
  label: string
  items: RowMenuItem[]
  disabled?: boolean
}

export default function RowMenu({ label, items, disabled }: Props) {
  const { id, open, onToggle, setButtonEl, setMenuEl } = useRowMenu()
  return <>
    <button ref={setButtonEl} type="button" className={styles.trigger} popoverTarget={id} aria-expanded={open} aria-label={label} disabled={disabled}>
      更多<Icon name="chevron" size={13} />
    </button>
    <div ref={setMenuEl} id={id} popover="auto" onToggle={onToggle} className={styles.menu} role="group" aria-label={label}>
      {items.map(item => (
        <button key={item.label} type="button" className={item.danger ? styles.danger : undefined} disabled={item.disabled} title={item.title} popoverTarget={id} popoverTargetAction="hide" onClick={item.onSelect}>
          {item.label}
        </button>
      ))}
    </div>
  </>
}

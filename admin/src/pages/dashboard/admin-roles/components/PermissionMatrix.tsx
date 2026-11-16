import { permissionGroups } from '../../../../utils/permissionCatalog'
import styles from '../styles/adminRoles.module.css'

interface Props {
  granted: string[]
  groupState: (groupId: string) => { count: number; total: number; all: boolean; none: boolean }
  onToggle: (key: string, checked: boolean) => void
  onToggleGroup: (groupId: string, checked: boolean) => void
}

// 动作级权限矩阵：每个页面一组，第一项为查看权限，其余为写操作。
export default function PermissionMatrix({ granted, groupState, onToggle, onToggleGroup }: Props) {
  return (
    <div className={styles.matrix}>
      {permissionGroups.map(group => {
        const state = groupState(group.id)
        return (
          <fieldset key={group.id} className={styles.group} data-none={state.none}>
            <legend>{group.label}<small>{state.count} / {state.total}</small></legend>
            <button type="button" className={styles.groupToggle} onClick={() => onToggleGroup(group.id, !state.all)} aria-label={`${state.all ? '清空' : '全选'}${group.label}权限`}>{state.all ? '清空' : '全选'}</button>
            <div className={styles.items}>
              {group.items.map((item, index) => (
                <label key={item.key} className={styles.item} data-view={index === 0 || undefined}>
                  <input type="checkbox" checked={granted.includes(item.key)} onChange={e => onToggle(item.key, e.target.checked)} />
                  <span>{item.label}<code>{item.key}</code></span>
                </label>
              ))}
            </div>
          </fieldset>
        )
      })}
    </div>
  )
}

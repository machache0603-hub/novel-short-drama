import type { ImageTaskPreset } from '../../../api/taskDefaults'
import { useImagePresetMenu } from '../logic/useImagePresetMenu'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/imagePresetMenu.module.css'

interface Props { presets: ImageTaskPreset[]; onChoose: (id: string | null) => void; toolbar?: boolean }
export default function ImagePresetMenu({ presets, onChoose, toolbar = false }: Props) {
  const { open, show, hide, toggle, setTriggerEl, setPopupEl, onKeyDown, choose } = useImagePresetMenu(onChoose)
  return <div className={styles.root} data-toolbar={toolbar} onMouseEnter={toolbar ? undefined : show} onMouseLeave={toolbar ? undefined : hide} onKeyDown={onKeyDown}>
    <button ref={setTriggerEl} className={styles.trigger} role={toolbar ? undefined : 'menuitem'} aria-label={toolbar ? '添加图片任务' : undefined} aria-haspopup="menu" aria-expanded={open} title={toolbar ? '选择图片分类预设' : undefined} onClick={toolbar ? toggle : show}><FlowIcon name="image" />{!toolbar && <span>图片</span>}<span className={styles.arrow} aria-hidden="true">›</span></button>
    {open && <div ref={setPopupEl} className={styles.popup} role="menu" aria-label="图片分类预设">
      <div className={styles.caption}>选择图片预设</div>
      <button className={styles.choice} role="menuitem" onClick={() => choose(null)}>空白图片任务</button>
      <div className={styles.separator} />
      {presets.map(preset => <button key={preset.id} className={styles.choice} role="menuitem" onClick={() => choose(preset.id)} title={preset.name}><span>{preset.name}</span><small>{preset.prompt || '仅预设名称与参数'}</small></button>)}
    </div>}
  </div>
}

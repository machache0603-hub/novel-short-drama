import type { NodeRole } from '../logic/types'
import { useCanvasCreateMenu } from '../logic/useCanvasCreateMenu'
import { FlowIcon } from './FlowIcons'
import styles from '../styles/contextMenu.module.css'
import type { ImageTaskPreset } from '../../../api/taskDefaults'
import ImagePresetMenu from './ImagePresetMenu'
interface Props { onAdd: (kind: NodeRole) => void; imagePresets: ImageTaskPreset[]; onAddImagePreset: (id: string | null) => void }
export default function CanvasCreateMenu({ onAdd, imagePresets, onAddImagePreset }: Props) {
  const { open, setTriggerEl, setPopupEl, show, hide, onKeyDown } = useCanvasCreateMenu()
  return <div className={styles.submenuRoot} onMouseEnter={show} onMouseLeave={hide} onKeyDown={onKeyDown}>
    <button ref={setTriggerEl} role="menuitem" aria-haspopup="menu" aria-expanded={open} onClick={show}><span className={styles.createIcon}>＋</span>新建节点<span className={styles.shortcut}>›</span></button>
    {open && <div ref={setPopupEl} className={styles.submenu} role="menu" aria-label="新建节点"><div className={styles.groupLabel}>添加节点</div>
      <button role="menuitem" onClick={() => onAdd('work')}><FlowIcon name="custom" />文本任务</button>
      {imagePresets.length ? <ImagePresetMenu presets={imagePresets} onChoose={onAddImagePreset} /> : <button role="menuitem" onClick={() => onAdd('image')}><FlowIcon name="image" />图片</button>}
      <button role="menuitem" onClick={() => onAdd('video')}><FlowIcon name="shot" />视频</button>
      <div className={styles.sep} />
      <button role="menuitem" onClick={() => onAdd('input')}><FlowIcon name="input" />输入</button>
      <button role="menuitem" onClick={() => onAdd('output')}><FlowIcon name="output" />输出</button>
      <button role="menuitem" onClick={() => onAdd('universal')}><FlowIcon name="custom" />万能任务</button>
    </div>}
  </div>
}

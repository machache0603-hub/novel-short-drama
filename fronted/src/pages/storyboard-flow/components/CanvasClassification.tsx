import { IMAGE_CATEGORY_CHOICES, type CanvasClassificationTools } from '../logic/canvasClassification'
import { useCanvasCreateMenu } from '../logic/useCanvasCreateMenu'
import styles from '../styles/contextMenu.module.css'

interface Props { tools: CanvasClassificationTools }
export default function CanvasClassification({ tools }: Props) {
  const { open, setTriggerEl, setPopupEl, show, hide, onKeyDown } = useCanvasCreateMenu()
  return <div className={styles.submenuRoot} onMouseEnter={show} onMouseLeave={hide} onKeyDown={onKeyDown}>
    <button ref={setTriggerEl} role="menuitem" aria-haspopup="menu" aria-expanded={open} disabled={!tools.enabled} onClick={show}>设置分类<span className={styles.shortcut}>{tools.imageCount} 张图片 ›</span></button>
    {open && <div ref={setPopupEl} className={styles.submenu} role="menu" aria-label="设置图片分类">
      {IMAGE_CATEGORY_CHOICES.map(choice => <button type="button" role="menuitemradio" key={choice.value} aria-checked={tools.category === choice.value} disabled={!tools.enabled} onClick={() => tools.onCategory(choice.value)}>{choice.label}{tools.category === choice.value && <span className={styles.shortcut}>✓</span>}</button>)}
    </div>}
  </div>
}

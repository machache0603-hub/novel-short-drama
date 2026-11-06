import { IMAGE_CATEGORY_CHOICES, type CanvasSelectionTools } from '../logic/canvasClassification'
import styles from '../styles/canvasClassification.module.css'

interface Props { tools: CanvasSelectionTools }
export default function CanvasClassification({ tools }: Props) {
  return <div className={styles.panel} aria-label="选中图片分类">
    {tools.mode ? <span className={styles.hint}>拖动框选参考图 · Esc 取消</span> : <>
      <span className={styles.count}>已选 {tools.imageCount} 张图片</span>
      <div className={styles.options} role="group" aria-label="设置图片分类">
        {IMAGE_CATEGORY_CHOICES.map(choice => <button type="button" key={choice.value} aria-pressed={tools.category === choice.value} disabled={!tools.enabled} onClick={() => tools.onCategory(choice.value)}>{choice.label}</button>)}
      </div>
    </>}
  </div>
}

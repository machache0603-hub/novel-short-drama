import styles from '../styles/refPreview.module.css'

interface RefPreviewProps {
  setEl: (el: HTMLDivElement | null) => void
}

// 附件引用卡片的悬浮放大预览:位置与显隐由 hook 直接写 DOM,不参与 React 渲染
export default function RefPreview({ setEl }: RefPreviewProps) {
  return (
    <div ref={setEl} className={styles.box} aria-hidden="true">
      <img alt="" />
    </div>
  )
}

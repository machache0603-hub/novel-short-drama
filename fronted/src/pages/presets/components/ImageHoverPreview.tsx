import styles from '../styles/characters.module.css'

interface Preview {
  src: string
  name: string
}

interface Props {
  preview: Preview | null
  setPreviewEl: (element: HTMLElement | null) => void
  onImageLoad: () => void
}

export default function ImageHoverPreview({ preview, setPreviewEl, onImageLoad }: Props) {
  if (!preview) return null

  return (
    <aside ref={setPreviewEl} className={styles.imageHoverPreview} aria-hidden="true">
      <img src={preview.src} alt="" onLoad={onImageLoad} />
      <span>{preview.name}</span>
    </aside>
  )
}

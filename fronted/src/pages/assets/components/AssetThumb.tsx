import type { AssetItem } from '../logic/types'
import styles from '../styles/grid.module.css'
import { imagePreviewUrl, mediaPosterUrl } from '../../../utils/mediaPreview'

interface AssetThumbProps {
  item: AssetItem
  mini?: boolean
}

// AssetThumb 资产缩略图:图片直接渲染、视频取首帧、音频显示波形图标、其他显示文档图标。
export default function AssetThumb({ item, mini }: AssetThumbProps) {
  if (item.kind === 'img' && item.url) {
    // draggable=false:禁止把缩略图拖出再放回页面,否则浏览器会把它当成新文件触发上传
    return <img className={styles.thumbMedia} src={imagePreviewUrl(item.url)} alt={item.name} loading="lazy" decoding="async" draggable={false} />
  }
  if (item.kind === 'video' && item.url) {
    return <><img className={styles.thumbMedia} src={mediaPosterUrl(item.url)} alt="视频封面" loading="lazy" decoding="async" draggable={false} /><span aria-label="视频">▷</span></>
  }
  if (item.kind === 'audio') {
    return (
      <svg width={mini ? 30 : 68} height={mini ? 14 : 30} viewBox="0 0 72 30" fill="var(--k-audio)" aria-hidden="true">
        {[4, 10, 18, 26, 14, 22, 8, 28, 16, 24, 10, 18, 6, 14, 22, 12].map((h, i) => (
          <rect key={i} x={i * 4.5} y={(30 - h) / 2} width="3" height={h} rx="1.5" />
        ))}
      </svg>
    )
  }
  return (
    <svg width={mini ? 16 : 30} height={mini ? 20 : 36} viewBox="0 0 30 36" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" aria-hidden="true">
      <path d="M4 2h14l8 8v24H4z" />
      <path d="M18 2v8h8M9 18h12M9 23h12M9 28h8" />
    </svg>
  )
}

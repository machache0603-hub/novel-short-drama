import type { PresetsController } from '../logic/usePresets'
import styles from '../styles/assetPick.module.css'
import { imagePreviewUrl, mediaPosterUrl } from '../../../utils/mediaPreview'

interface Props {
  p: PresetsController
}

// 从资产库挑选角色媒体(图片、音频、视频,多选);画布插入用途仍由逻辑层限制为图片。
export default function AssetPickDialog({ p }: Props) {
  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && p.closePicker()}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="从资产库选择形象">
        <div className={styles.head}>
          <h4>从资产库选择</h4>
          <select
            className={styles.dirSel}
            aria-label="目录筛选"
            value={p.pickerDir}
            onChange={(e) => p.onPickerDirChange(e.target.value)}
          >
            <option value="">全部目录</option>
            {p.assetDirs.map((d) => (
              <option key={d.path} value={d.path}>
                {d.label}
              </option>
            ))}
          </select>
          <input value={p.pickerQ} placeholder="按名称搜索(全库)…" onChange={(e) => p.onPickerQChange(e.target.value)} />
          <button className={styles.close} aria-label="关闭" onClick={p.closePicker}>
            ✕
          </button>
        </div>
        <div className={styles.grid} data-scroll="true">
          {p.pickerLoading && <div className={styles.hint}>正在读取资产库…</div>}
          {!p.pickerLoading && p.pickerViews.length === 0 && <div className={styles.hint}>没有找到可用媒体</div>}
          {p.pickerViews.map((a) => (
            <button
              key={a.id}
              className={styles.cell}
              aria-pressed={a.selected}
              title={`${a.dir}/${a.name} · 单击勾选,双击直接确认`}
              onClick={() => p.togglePickerItem(a.id)}
              onDoubleClick={() => p.onPickerItemDoubleClick(a.id)}
            >
              {a.kind === 'img' ? (
                <img src={imagePreviewUrl(a.thumb)} alt={a.name} loading="lazy" decoding="async" />
              ) : a.kind === 'video' ? (
                <img src={mediaPosterUrl(a.thumb)} alt="视频封面" loading="lazy" decoding="async" />
              ) : (
                <i className={styles.mediaGlyph}>♫</i>
              )}
              <span>{a.name}</span>
              <small>{a.kindText}</small>
            </button>
          ))}
        </div>
        <div className={styles.foot}>
          <button className={styles.ghost} onClick={p.closePicker}>
            取消
          </button>
          <button className={styles.primary} onClick={p.confirmPicker}>
            添加所选
          </button>
        </div>
      </div>
    </div>
  )
}

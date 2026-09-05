import type { AssetsController } from '../logic/useAssets'
import styles from '../styles/dialog.module.css'

interface AssetDialogProps {
  as: AssetsController
}

// AssetDialog 页面居中弹窗:输入类(新建目录/重命名/标签)与确认类(删除)共用。
export default function AssetDialog({ as }: AssetDialogProps) {
  const d = as.dialog
  if (!d) return null
  return (
    <div
      className={styles.overlay}
      onMouseDown={as.onDialogOverlayMouseDown}
      onClick={as.onDialogOverlayClick}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label={d.title}>
        <div className={styles.head}>
          <h4>{d.title}</h4>
          <button className={styles.close} aria-label="关闭" onClick={as.onDialogCancel}>
            ✕
          </button>
        </div>
        {d.desc && <p className={styles.desc}>{d.desc}</p>}
        {d.withInput && (
          <input
            className={styles.input}
            value={d.value}
            placeholder={d.placeholder}
            autoFocus
            onChange={(e) => as.onDialogChange(e.target.value)}
            onKeyDown={as.onDialogKeyDown}
          />
        )}
        <div className={styles.btns}>
          <span className={styles.flex} />
          <button className={styles.btn} onClick={as.onDialogCancel}>
            取消
          </button>
          <button
            className={`${styles.btn} ${d.danger ? styles.danger : styles.primary}`}
            onClick={as.onDialogConfirm}
          >
            {d.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

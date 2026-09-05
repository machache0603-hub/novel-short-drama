import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/assetPicker.module.css'

interface AssetPickerDialogProps {
  flow: FlowController
}

export default function AssetPickerDialog({ flow }: AssetPickerDialogProps) {
  if (!flow.pickerOpen) return null
  return (
    <div className={styles.overlay} onClick={flow.onPickerOverlayClick}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="从资产库选择附件">
        <div className={styles.head}>
          <h4>从资产库选择</h4>
          <button className={styles.close} aria-label="关闭" onClick={flow.closeAssetPicker}>
            ✕
          </button>
        </div>
        <div className={styles.controls}>
          <select
            className={styles.dirSel}
            aria-label="目录"
            value={flow.pickerDir}
            onChange={(e) => flow.onPickerDirChange(e.target.value)}
          >
            <option value="*">全部目录</option>
            {flow.pickerDirs.map((d) => (
              <option key={d.path} value={d.path}>
                {d.label}
              </option>
            ))}
          </select>
          <input
            className={styles.search}
            placeholder="搜索名称…"
            value={flow.pickerQ}
            onChange={(e) => flow.onPickerQChange(e.target.value)}
          />
        </div>
        <div className={styles.list}>
          {flow.pickerLoading ? (
            <div className={styles.empty}>加载中…</div>
          ) : flow.pickerViews.length === 0 ? (
            <div className={styles.empty}>没有匹配的资产</div>
          ) : (
            flow.pickerViews.map((it) => (
              <button
                key={it.id}
                className={styles.item}
                aria-pressed={it.selected}
                title={it.dir ? `${it.dir}/${it.name}` : it.name}
                onClick={() => flow.togglePickerItem(it.id)}
                onDoubleClick={() => flow.confirmPickerItemNow(it.id)}
              >
                {it.thumb ? (
                  <img className={styles.thumb} src={it.thumb} alt="" loading="lazy" />
                ) : (
                  <span className={styles.fileKind}>{it.kind}</span>
                )}
                <span className={styles.name}>{it.name}</span>
              </button>
            ))
          )}
        </div>
        <div className={styles.foot}>
          <span className={styles.count}>已选 {flow.pickerSelCount} 项 · 双击可直接添加</span>
          <span className={styles.flex} />
          <button className={styles.btn} onClick={flow.closeAssetPicker}>
            取消
          </button>
          <button
            className={`${styles.btn} ${styles.primary}`}
            disabled={flow.pickerSelCount === 0}
            onClick={flow.confirmAssetPicker}
          >
            添加为附件
          </button>
        </div>
      </div>
    </div>
  )
}

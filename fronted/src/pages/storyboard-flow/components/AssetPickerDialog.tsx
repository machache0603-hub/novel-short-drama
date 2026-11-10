import type { FlowController } from '../logic/useStoryboardFlow'
import styles from '../styles/assetPicker.module.css'
import AssetPickerList from './AssetPickerList'
import { useMentionAssetDialog } from '../logic/useMentionAssetDialog'

interface AssetPickerDialogProps {
  flow: FlowController
}

export default function AssetPickerDialog({ flow }: AssetPickerDialogProps) {
  const { setPanel, onKeyDown } = useMentionAssetDialog(flow.pickerOpen && flow.pickerForMention, flow.closeAssetPicker)
  if (!flow.pickerOpen) return null
  return (
    <div className={styles.overlay} onClick={flow.onPickerOverlayClick}>
      <div ref={setPanel} onKeyDown={onKeyDown} className={styles.modal} role="dialog" aria-modal="true" aria-label={flow.pickerForMention ? '从资产库选择参考图' : '从资产库选择附件'}>
        <div className={styles.head}>
          <h4>{flow.pickerForMention ? '从资产库选择参考图' : '从资产库选择'}</h4>
          <button className={styles.btn} onClick={flow.refreshPicker} disabled={flow.pickerLoading}>刷新</button>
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
        <AssetPickerList key={flow.pickerViewKey} flow={flow} />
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
            {flow.pickerForMention ? '插入引用' : '添加为附件'}
          </button>
        </div>
      </div>
    </div>
  )
}

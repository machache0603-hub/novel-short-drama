import type { PresetsController } from '../logic/usePresets'
import { KIND_LABELS, KIND_ORDER } from '../logic/types'
import styles from '../styles/presets.module.css'

interface Props {
  p: PresetsController
}

export default function BulkCopyDialog({ p }: Props) {
  if (!p.bulkCopyOpen) return null

  return (
    <div className={styles.confirmOverlay} onMouseDown={(event) => event.target === event.currentTarget && p.closeBulkCopy()}>
      <div className={styles.bulkCopyBox} role="dialog" aria-modal="true" aria-label="批量复制角色卡">
        <h4>一键复制角色卡</h4>
        <p>
          复制当前作品分类“{p.characterCollection === '*' ? '全部' : (p.characterCollection || '未分类')}”中的资料。
          可单独选择人物、场景或道具；图片会随富文本一起进入剪贴板，并始终保留资产原文件名。
        </p>
        <div className={styles.bulkKindList} role="group" aria-label="选择要复制的资料类型">
          {KIND_ORDER.map((kind) => (
            <label key={kind} className={styles.bulkKindOption} data-checked={p.bulkCopyKinds[kind]}>
              <input
                type="checkbox"
                checked={p.bulkCopyKinds[kind]}
                onChange={() => p.toggleBulkCopyKind(kind)}
              />
              <span>{KIND_LABELS[kind]}</span>
              <i>{p.bulkCopyCounts[kind]} 项</i>
            </label>
          ))}
        </div>
        <small className={styles.bulkCopyHint}>
          粘贴到支持富文本的编辑器可带出全部图片；普通文本应用会得到完整资料与未改名的媒体清单。
        </small>
        <div className={styles.importBtns}>
          <span>已选择 {p.bulkCopyTotal} 项</span>
          <span className={styles.importFlex} />
          <button disabled={p.bulkCopyRunning} onClick={p.closeBulkCopy}>取消</button>
          <button
            className={styles.importPrimary}
            disabled={p.bulkCopyRunning || p.bulkCopyTotal === 0}
            onClick={p.copySelectedCharacterCards}
          >
            {p.bulkCopyRunning ? '正在读取并复制图片…' : '复制到剪贴板'}
          </button>
        </div>
      </div>
    </div>
  )
}

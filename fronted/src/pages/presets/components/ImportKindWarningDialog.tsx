import type { PresetsController } from '../logic/usePresets'
import { KIND_LABELS } from '../logic/types'
import styles from '../styles/presets.module.css'

interface Props {
  p: PresetsController
}

export default function ImportKindWarningDialog({ p }: Props) {
  const warning = p.importKindWarning
  if (!warning) return null

  return (
    <div className={`${styles.confirmOverlay} ${styles.kindWarningOverlay}`}>
      <section className={styles.kindWarningBox} role="alertdialog" aria-modal="true" aria-label="AI 导入类型检测提醒">
        <h4>AI 检测到资料类型不一致</h4>
        <p>
          {warning.model} 检测到以下资料与计划导入类型不同。请返回修改类型，或确认仍按原计划导入。
        </p>
        <div className={styles.kindWarningList} data-scroll="true">
          {warning.rows.map((row) => (
            <article key={`${row.index}:${row.name}`}>
              <div>
                <b>第 {row.index} 条 · {row.name}</b>
                <span>{row.reason}</span>
              </div>
              <em>{KIND_LABELS[row.intendedKind]} → AI 判断为 {KIND_LABELS[row.detectedKind]}</em>
            </article>
          ))}
        </div>
        <div className={styles.importBtns}>
          <span className={styles.importFlex} />
          <button disabled={p.busy} onClick={p.cancelImportKindWarning}>返回修改</button>
          <button className={styles.warningConfirm} disabled={p.busy} onClick={p.confirmImportKindWarning}>
            仍按原类型导入
          </button>
        </div>
      </section>
    </div>
  )
}

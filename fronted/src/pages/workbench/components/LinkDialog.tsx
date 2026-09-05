import type { WorkbenchController } from '../logic/useWorkbench'
import styles from '../styles/linkDialog.module.css'

interface LinkDialogProps {
  wb: WorkbenchController
}

export default function LinkDialog({ wb }: LinkDialogProps) {
  if (!wb.linkDialog) return null
  return (
    <div className={styles.overlay} onClick={wb.onLinkOverlayClick}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="插入链接">
        <h4>插入链接</h4>
        <input
          className={styles.input}
          type="text"
          placeholder="example.com(不带协议自动补 https://)"
          aria-label="链接地址"
          value={wb.linkUrl}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => wb.setLinkUrl(e.target.value)}
          onKeyDown={wb.onLinkDialogKeyDown}
        />
        <p className={styles.hint}>选中文字会变成链接;没有选中则在光标处插入地址。Enter 确定 · Esc 取消</p>
        <div className={styles.row}>
          <button className={styles.btn} onClick={wb.closeLinkDialog}>
            取消
          </button>
          <button className={`${styles.btn} ${styles.primary}`} onClick={wb.confirmLinkDialog}>
            确定
          </button>
        </div>
      </div>
    </div>
  )
}

import styles from '../styles/canvasSaveNotice.module.css'

interface Props { message: string; onDismiss: () => void }

export default function CanvasSaveNotice({ message, onDismiss }: Props) {
  return <div className={styles.notice} role="alert" aria-atomic="true">
    <div><p>{message}</p><small>当前页面的修改仍保留，尚未保存到服务器。</small></div>
    <button type="button" aria-label="关闭保存失败提示" onClick={onDismiss}>关闭</button>
  </div>
}

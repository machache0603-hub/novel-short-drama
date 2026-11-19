import { useImageSubjectDialog, type ImageSubjectDialogProps } from '../logic/useImageSubjectDialog'
import styles from '../styles/imageSubjectDialog.module.css'

export default function ImageSubjectDialog(props: ImageSubjectDialogProps) {
  const ui = useImageSubjectDialog(props)
  const { setDialogEl } = ui
  return <dialog ref={setDialogEl}className={styles.dialog} aria-label="设置主体与形象" onKeyDown={ui.onKeyDown} onCancel={ui.onCancel} onClick={ui.stopPropagation} onMouseDown={ui.stopPropagation}>
    <header className={styles.head}>
      <div><h2>设置主体与形象</h2><p>同一人物、场景或道具有多套造型时，给每张图填同一个主体和不同形象。匹配参考图时按正文写明的形象自动预选。</p></div>
      <button type="button" className={styles.close} aria-label="关闭设置主体与形象" onClick={ui.close}>×</button>
    </header>
    <label className={styles.subject}>
      <span>主体</span>
      <input list="image-subject-options" aria-label="主体名称" value={ui.name} maxLength={ui.nameMax} autoFocus placeholder={ui.mixed ? '多个主体，留空保持各自原名' : '如：张三、林昭木屋、石斧'} onChange={event => ui.setName(event.target.value)} />
      <datalist id="image-subject-options">{ui.subjectOptions.map(option => <option key={option} value={option} />)}</datalist>
    </label>
    <div className={styles.table} role="group" aria-label="各图片的形象">
      <div className={styles.columns} aria-hidden="true"><span>图片</span><span>形象</span><span>关键词</span><span>默认</span></div>
      {ui.rows.map(row => <div className={styles.row} key={row.id}>
        <div className={styles.image}>{row.thumb ? <img src={row.thumb} alt="" loading="lazy" /> : <span />}<small title={row.title}>{row.title}</small></div>
        <input list="image-look-options" aria-label={`形象 ${row.title}`} value={row.look} maxLength={ui.lookMax} placeholder="如：冬装" onChange={event => ui.updateRow(row.id, { look: event.target.value })} />
        <input aria-label={`关键词 ${row.title}`} value={row.keywords} placeholder="冬天，棉袄" onChange={event => ui.updateRow(row.id, { keywords: event.target.value })} />
        <label className={styles.default} title="正文没写明形象时预选这一张"><input type="checkbox" aria-label={`设为默认形象 ${row.title}`} checked={row.isDefault} onChange={() => ui.toggleDefault(row.id)} /><span>默认</span></label>
      </div>)}
      <datalist id="image-look-options">{ui.lookOptions.map(option => <option key={option} value={option} />)}</datalist>
    </div>
    <p className={styles.hint}>正文的介绍里出现形象名或关键词（如「张三（冬装）」「造型：冬装」「身穿棉袄」）即视为写明；同一主体只能有一个默认形象。</p>
    {ui.error && <p role="alert" className={styles.error}>{ui.error}</p>}
    <footer className={styles.foot}>
      {ui.hasManual && <button type="button" className={styles.ghost} onClick={ui.clearAll}>清除标注</button>}
      <span />
      <button type="button" onClick={ui.close}>取消</button>
      <button type="button" className={styles.primary} onClick={ui.save}>保存</button>
    </footer>
  </dialog>
}

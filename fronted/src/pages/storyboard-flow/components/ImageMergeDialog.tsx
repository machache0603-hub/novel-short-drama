import type { ImageMergeUI } from '../logic/useImageMerge'
import { useFlowDialog } from '../logic/useFlowDialog'
import theme from '../styles/referencePickerTheme.module.css'
import dialogStyles from '../styles/workflowDialog.module.css'
import styles from '../styles/imageMergeDialog.module.css'

export default function ImageMergeDialog({ ui }: { ui: ImageMergeUI }) {
  const { setDialogEl, onKeyDown, onOverlay } = useFlowDialog(ui.close)
  return <div className={`${theme.surface} ${dialogStyles.overlay}`} onMouseDown={onOverlay}>
    <section className={`${dialogStyles.dialog} ${styles.dialog}`} role="dialog" aria-modal="true" aria-label="合并图片为多个版本" ref={setDialogEl} tabIndex={-1} onKeyDown={onKeyDown}>
      <header><div><h2>合并图片为多个版本</h2><p className={styles.subtitle}>核对图片后确认，保留目标块的名称、位置和分组。</p></div><button type="button" className={dialogStyles.close} disabled={ui.busy} onClick={ui.close} aria-label="关闭合并图片">×</button></header>
      <div className={`${dialogStyles.content} ${styles.content}`}>
        <p className={styles.note}>来源图片会成为目标块中的独立版本，原图片文件保留。关联任务将引用目标块当前采用的图片；手动添加的固定素材保持原图。一次撤销可恢复本次合并。</p>
        {ui.choices.map(group => <section key={group.key} className={styles.group} data-enabled={group.enabled}>
          <label className={styles.groupTitle}><input type="checkbox" checked={group.enabled} disabled={ui.busy || ui.applied} onChange={event => ui.toggle(group.key, event.target.checked)} /><strong>{group.title}</strong><span>{group.nodes.length} 个图片块</span></label>
          <div className={styles.sources}>{group.nodes.map(node => <article key={node.id}><img src={node.thumb} alt="" loading="lazy" /><div><strong>{node.title}</strong><small>{node.versions} 个版本{group.targetId === node.id ? ' · 保留目标' : ''}</small></div></article>)}</div>
          <label className={styles.target}>保留目标块<select aria-label={`保留目标 ${group.title}`} value={group.targetId} disabled={group.fixedTarget || !group.enabled || ui.busy || ui.applied} onChange={event => ui.setTarget(group.key, event.target.value)}>{group.nodes.map(node => <option key={node.id} value={node.id}>{node.title} · {node.id}</option>)}</select></label>
          <fieldset className={styles.versions} disabled={!group.enabled || ui.busy || ui.applied}><legend>合并后当前采用的图片</legend>
            {group.versions.map(version => <label key={version.key} data-selected={version.key === group.currentKey}><input type="radio" name={`merge-current-${group.key}`} value={version.key} checked={version.key === group.currentKey} onChange={() => ui.setCurrent(group.key, version.key)} /><img src={version.thumb} alt="" loading="lazy" /><span><strong>{version.nodeTitle}</strong><small>{version.name}</small><small>{version.current ? '此来源当前采用' : '历史版本'}{version.key === group.currentKey ? ' · 合并后采用' : ''}</small></span></label>)}
          </fieldset>
        </section>)}
        <section className={styles.affected} aria-label="受影响的下游任务"><h3>受影响的下游任务（{ui.affected.length}）</h3>{ui.affected.length ? <><ul>{ui.affected.map(node => <li key={node.id}>{node.title}</li>)}</ul><label className={styles.acknowledge}><input type="checkbox" checked={ui.acknowledged} disabled={ui.busy || ui.applied} onChange={event => ui.acknowledge(event.target.checked)} />我已核对这些任务将引用合并后当前采用的图片</label></> : <p>没有关联的下游任务。</p>}<small>正在提交、生成、暂停待核对或上传素材的相关任务会阻止合并。</small></section>
        {ui.error && <p className={styles.error} role="alert">{ui.error}</p>}
      </div>
      <footer><button type="button" className={dialogStyles.button} disabled={ui.busy} onClick={ui.close}>{ui.applied ? '关闭' : '取消'}</button><button type="button" className={`${dialogStyles.button} ${dialogStyles.primary}`} disabled={ui.busy || !ui.canConfirm} onClick={ui.confirm}>{ui.busy ? '正在保存…' : ui.applied ? '已合并，待保存' : '确认合并并保存'}</button></footer>
    </section>
  </div>
}

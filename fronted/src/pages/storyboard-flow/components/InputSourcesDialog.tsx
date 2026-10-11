import type { InputSourceView } from '../logic/inputSources'
import { useFlowDialog } from '../logic/useFlowDialog'
import TextDifference from './TextDifference'
import styles from '../styles/inputSources.module.css'
import dialogStyles from '../styles/workflowDialog.module.css'
interface Props { view: InputSourceView; onClose: () => void; onLocate: (id: string) => void; onRestore: () => void; restoring: boolean }
export default function InputSourcesDialog({ view, onClose, onLocate, onRestore, restoring }: Props) {
  const { setDialogEl, onKeyDown, onOverlay } = useFlowDialog(onClose)
  return <div className={dialogStyles.overlay} onMouseDown={onOverlay}><section className={`${dialogStyles.dialog} ${dialogStyles.wide}`} role="dialog" aria-modal="true" aria-label="输入来源与差异" tabIndex={-1} ref={setDialogEl} onKeyDown={onKeyDown}>
    <header><div><span className={dialogStyles.eyebrow}>{view.title}</span><h2>输入来源与差异</h2></div><button className={dialogStyles.close} aria-label="关闭输入来源" onClick={onClose}>×</button></header>
    <div className={dialogStyles.content}>
      <h3>输入文本来源</h3><p className={dialogStyles.hint}>按连线顺序展示直接上游的输出；附件和角色资料作为额外上下文单独列出。</p>
      <div className={styles.sources}>{view.texts.map(source => <section key={source.id}><div className={styles.sourceHeading}><strong>{source.title}</strong><span>{source.truncated ? '正文未读取完整' : source.ready ? '可用' : '尚未完成'}</span><button className={dialogStyles.button} onClick={() => onLocate(source.id)}>定位任务</button></div><pre>{source.text || '暂无输出内容'}</pre></section>)}</div>
      {view.overridden && <><h3>当前视频的局部修改</h3><p className={dialogStyles.hint}>高亮从第一处到最后一处修改的文本范围；这些修改只用于当前视频。</p><TextDifference before={view.automatic} after={view.current} beforeLabel="上游合并原文" afterLabel="当前视频输入" /></>}
      <h3>图片与附件来源</h3>{view.files.length ? <div className={styles.files}>{view.files.map(file => <div key={`${file.sourceId}:${file.assetId}`}>{file.thumb ? <img src={file.thumb} alt={file.name} loading="lazy" /> : <span className={styles.fileIcon}>{file.kind === 'audio' ? '音频' : '文件'}</span>}<div><strong>{file.name}</strong><button onClick={() => onLocate(file.sourceId)}>来自：{file.source}</button></div></div>)}</div> : <p className={dialogStyles.hint}>没有附件。</p>}
      {view.roles.length > 0 && <><h3>引用角色资料</h3><div className={styles.sources}>{view.roles.map(role => <section key={role.id}><strong>角色卡 · {role.name}</strong>{role.thumb && <img className={styles.roleImage} src={role.thumb} alt={`${role.name}主形象`} />}<pre>{role.description}</pre></section>)}</div></>}
    </div>
    <footer><button className={dialogStyles.button} onClick={onClose}>关闭</button>{view.canRestore && <button className={`${dialogStyles.button} ${dialogStyles.primary}`} disabled={restoring} onClick={onRestore}>{restoring ? '恢复中…' : '恢复上游输入'}</button>}</footer>
  </section></div>
}

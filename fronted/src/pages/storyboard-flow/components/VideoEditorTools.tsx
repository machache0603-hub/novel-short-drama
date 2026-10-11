import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import type { videoEditorView } from '../logic/useVideoEditor'
import { useVideoEditorTools } from '../logic/useVideoEditorTools'
import { VideoAdvancedSettings } from './VideoParameters'
import { FlowIcon, IconChevronUp, IconSliders } from './FlowIcons'
import styles from '../styles/videoEditorTools.module.css'

interface Props { flow: FlowController; node: NodeView; view: ReturnType<typeof videoEditorView> }

export default function VideoEditorTools({ flow, node, view }: Props) {
  const { open, toggle, close, setToolsEl, materialsId, advancedId } = useVideoEditorTools(flow.flushEditorDrafts)
  return (
    <aside className={styles.tools} ref={setToolsEl} aria-label="视频编辑扩展设置">
      <div className={styles.tool}>
        <button className={styles.trigger} data-tool="materials" aria-expanded={open === 'materials'} aria-controls={materialsId} onClick={() => toggle('materials')}><FlowIcon name="input" /><span>补充资料</span><IconChevronUp className={styles.chevron} /></button>
        <section className={styles.dropdown} id={materialsId} hidden={open !== 'materials'} aria-label="补充资料设置">
          <div className={styles.heading}><div><h3>补充资料</h3><p>可选文本附件 · {view.extraAttachments.length} 个</p></div><button className={styles.close} aria-label="收起补充资料" onClick={() => close()}>×</button></div>
          <div className={styles.content} data-scroll="true">
            <div className={styles.attachments}>
              {view.extraAttachments.map((item) => <div className={styles.attachment} key={item.assetId}>
                <span className={styles.attachmentPick}><FlowIcon name="input" /><span title={item.name}>{item.name}</span></span>
                <button className={styles.close} aria-label={`移除附件 ${item.name}`} onClick={() => flow.removeAttachment(node.id, item.assetId)}>×</button>
              </div>)}
            </div>
            {view.extraAttachments.length === 0 && <p className={styles.empty}>暂无补充资料，可添加文本文件供任务使用。</p>}
            <button className={styles.button} onClick={() => flow.pickAttachFilesFor(node.id, view.uploadAccept)}>添加文本资料</button>
          </div>
        </section>
      </div>
      <div className={styles.tool}>
        <button className={styles.trigger} data-tool="advanced" aria-expanded={open === 'advanced'} aria-controls={advancedId} onClick={() => toggle('advanced')}><IconSliders /><span>高级设置</span><IconChevronUp className={styles.chevron} /></button>
        <section className={styles.dropdown} id={advancedId} hidden={open !== 'advanced'} aria-label="视频高级设置">
          <div className={styles.heading}><div><h3>高级设置</h3><p>任务名称、连接点、记忆与视频文件</p></div><button className={styles.close} aria-label="收起高级设置" onClick={() => close()}>×</button></div>
          <div className={styles.content} data-scroll="true"><VideoAdvancedSettings flow={flow} node={node} view={view} /></div>
        </section>
      </div>
    </aside>
  )
}

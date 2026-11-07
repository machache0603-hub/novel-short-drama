import type { FlowController } from '../logic/useStoryboardFlow'
import type { NodeView } from '../logic/types'
import { useNodeOutputHistory } from '../logic/useNodeOutputHistory'
import styles from '../styles/nodeOutputHistory.module.css'
import LazyMedia from '../../../components/LazyMedia'
import { imagePreviewUrl } from '../../../utils/mediaPreview'

interface Props { node: NodeView; flow: FlowController }

export default function NodeOutputHistory({ node, flow }: Props) {
  const { open, id, setRootEl, toggle, close } = useNodeOutputHistory(flow.flushEditorDrafts)
  return <div className={styles.root} ref={setRootEl}>
    <button className={styles.trigger} type="button" aria-label="历史输出" aria-expanded={open} aria-controls={id} onClick={toggle}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 7a5.5 5.5 0 1 1 .8 4M2.5 3.5V7H6M8 4.5V8l2.3 1.5" /></svg>
      <span>历史输出</span>
      <svg className={styles.chevron} width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4.5 6.25 3.5 3.5 3.5-3.5" /></svg>
    </button>
    {open && <section className={styles.popover} id={id} role="region" aria-label="历史输出内容">
      <div className={styles.heading}><div><h3>历史输出</h3><p>{node.output || node.outputUrl ? '最近一次输出' : node.runDisabled ? '任务运行中' : '当前任务暂无输出'}</p></div><button className={styles.close} aria-label="收起历史输出" onClick={() => close()}>×</button></div>
      <div className={styles.content} data-scroll="true">
        {node.output || node.outputUrl ? <>
          {node.outputUrl && (node.outputMime.startsWith('video/') ? <LazyMedia key={node.outputUrl} className={styles.media} url={node.outputUrl} label="任务输出" /> : <img className={styles.media} src={imagePreviewUrl(node.outputUrl)} alt="任务输出" loading="lazy" />)}
          {node.output && <><div className={styles.output} data-expanded={flow.outputExpanded} data-scroll="true">{node.output}</div><button className={styles.expand} onClick={flow.toggleOutputExpanded}>{flow.outputExpanded ? '收起全文' : '展开全文'}</button></>}
        </> : <p className={styles.empty}>{node.runDisabled ? '等待本次运行结果…' : '运行任务后，可在这里查看输出。'}</p>}
      </div>
      {(node.output || node.outputUrl) && <div className={styles.actions}><button disabled={!node.output} onClick={() => flow.copyNodeOutput(node.id)}>复制</button><button onClick={() => flow.saveOutputToWorkspace(node.id)}>存工作区</button><button onClick={() => flow.saveOutputToAsset(node.id)}>存资产库</button></div>}
    </section>}
  </div>
}

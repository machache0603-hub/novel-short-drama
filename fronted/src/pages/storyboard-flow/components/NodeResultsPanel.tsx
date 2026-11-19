import type { CanvasDownloadBusy } from '../logic/canvasSaveFile'
import { createPortal } from 'react-dom'
import type { NodeResultsController } from '../logic/useNodeResults'
import type { NodeResult } from '../logic/nodeResults'
import ResultMedia from './ResultMedia'
import styles from '../styles/nodeResults.module.css'
interface Props { history:NodeResultsController; onDownload:(result:NodeResult)=>void; downloadBusy?:CanvasDownloadBusy }
export default function NodeResultsPanel({history,onDownload,downloadBusy}:Props){
 const {viewer,active,setPanelEl}=history
 return viewer && !viewer.inlineVideo ? createPortal(<div className={styles.backdrop} onMouseDown={history.onBackdrop} onKeyDown={history.onKeyDown}>
  <section ref={setPanelEl} className={styles.panel} data-agent-launcher-avoid="" role="dialog" aria-modal="true" aria-label={`${viewer.title} · ${active?.imageVersion ? '图片版本' : '生成结果'}`}>
   <div className={styles.content} data-scroll="true">
    {active?<>
     {active.url ? <ResultMedia key={active.id} result={active} current={history.isCurrent} disabled={history.disabled} onAdopt={history.adopt} onClose={history.close} onDownload={onDownload} downloadBusy={downloadBusy}/> : <><header><strong>{history.isCurrent ? '当前结果' : '历史结果'}{active.state?.outputTruncated && ' · 摘要'}</strong><div><button onClick={history.adopt} disabled={history.disabled || history.isCurrent}>采用此结果</button><button onClick={history.copy} disabled={history.copyDisabled} aria-label="复制当前结果">复制</button><button onClick={history.close} aria-label="收起生成结果">×</button></div></header><pre className={styles.output} aria-busy={viewer.loading}>{active.output}</pre></>}
    </>:<p className={styles.empty}>暂无已保存的生成结果</p>}
    {viewer.error && <p role="alert">{viewer.error}<button onClick={history.retry}>重试</button></p>}
   </div>
   <footer>{active?.sourceLabel && <span className={styles.sourceLabel}>{active.sourceLabel}</span>}<div className={styles.pager}><button onClick={history.previous} disabled={viewer.items.length<2} aria-label={active?.imageVersion ? '上一个图片版本' : '上一个生成结果'}><svg viewBox="0 0 20 20"><path d="m12 4-6 6 6 6"/></svg></button><span className={styles.pagerCount} aria-live="polite">{viewer.items.length?viewer.index+1:0} / {viewer.items.length}</span><button onClick={history.next} disabled={viewer.items.length<2} aria-label={active?.imageVersion ? '下一个图片版本' : '下一个生成结果'}><svg viewBox="0 0 20 20"><path d="m8 4 6 6-6 6"/></svg></button></div></footer>
  </section>
 </div>,document.body):null
}

import { createPortal } from 'react-dom'
import type { NodeResultsController } from '../logic/useNodeResults'
import ResultMedia from './ResultMedia'
import styles from '../styles/nodeResults.module.css'
interface Props { history:NodeResultsController }
export default function NodeResultsPanel({history}:Props){
 const {viewer,active,setPanelEl}=history
 return viewer ? createPortal(<div className={styles.backdrop} onMouseDown={history.onBackdrop} onKeyDown={history.onKeyDown}>
  <section ref={setPanelEl} className={styles.panel} role="dialog" aria-modal="true" aria-label={`${viewer.title} · 生成结果`}>
   <div className={styles.content} data-scroll="true">
    {viewer.loading?<p className={styles.empty} role="status">正在读取此版本…</p>:viewer.error?<p role="alert">{viewer.error}<button onClick={history.retry}>重试</button></p>:active?<>
     {active.url ? <ResultMedia key={active.id} result={active} current={history.isCurrent} disabled={history.disabled} onAdopt={history.adopt} onClose={history.close}/> : <><header><strong>{history.isCurrent ? '当前结果' : '历史结果'}</strong><div><button onClick={history.adopt} disabled={history.disabled || history.isCurrent}>采用此结果</button><button onClick={history.copy} aria-label="复制当前结果">复制</button><button onClick={history.close} aria-label="收起生成结果">×</button></div></header><pre className={styles.output}>{active.output}</pre></>}
    </>:<p className={styles.empty}>暂无已保存的生成结果</p>}
   </div>
   <footer><div className={styles.pager}><button onClick={history.previous} disabled={viewer.items.length<2||viewer.loading} aria-label="上一个生成结果"><svg viewBox="0 0 20 20"><path d="m12 4-6 6 6 6"/></svg></button><span className={styles.pagerCount} aria-live="polite">{viewer.items.length?viewer.index+1:0} / {viewer.items.length}</span><button onClick={history.next} disabled={viewer.items.length<2||viewer.loading} aria-label="下一个生成结果"><svg viewBox="0 0 20 20"><path d="m8 4 6 6-6 6"/></svg></button></div>{active && <div className={styles.parameters} aria-label="此版本的生成参数">{active.model&&<span>{history.modelLabel}</span>}{history.parameterLabel&&<span>{history.parameterLabel}</span>}{!active.model&&!history.parameterLabel&&<span>参数未保存</span>}</div>}</footer>
  </section>
 </div>,document.body):null
}

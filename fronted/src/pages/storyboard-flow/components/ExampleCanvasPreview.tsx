import type { PublishedExample } from '../../../api/exampleCanvas'
import { useExampleCanvasPreview } from '../logic/useExampleCanvasPreview'
import styles from '../styles/exampleCanvasPreview.module.css'
import LazyMedia from '../../../components/LazyMedia'

export default function ExampleCanvasPreview({ example }: { example: PublishedExample }) {
 const view = useExampleCanvasPreview(example)
 return <div className={styles.canvas}>
  <svg className={styles.graph} viewBox={view.viewBox} aria-label="只读示例画布" onPointerDown={view.pointerDown} onPointerMove={view.pointerMove} onPointerUp={view.pointerUp} onPointerCancel={view.pointerUp} onLostPointerCapture={view.pointerUp} onDragStart={event => event.preventDefault()}>
   {view.groups.map(group => <g key={group.id}><rect x={group.x} y={group.y} width={group.width} height={group.height} rx="16" className={styles.group} /><text x={group.x + 14} y={group.y + 26} className={styles.groupLabel}>{group.name}</text></g>)}
   {view.edges.map(edge => <path key={edge.id} d={edge.d} className={edge.version ? styles.versionEdge : styles.edge} />)}
   {view.nodes.map(node => <foreignObject key={node.id} x={node.x} y={node.y} width="236" height="188"><button className={styles.node} onClick={() => view.select(node.id)} aria-label={`查看任务：${node.title}`}>
    <strong>{node.title}</strong><div className={styles.content}>
     {node.kind === 'image' && node.url ? <img src={node.url} alt={node.title} loading="lazy" decoding="async" draggable={false} /> : node.kind === 'video' && node.url ? <p>视频 · 点击查看</p> : <p>{node.kind === 'audio' ? '音频素材 · 点击查看' : node.output || node.text || '点击查看任务详情'}</p>}
    </div>
   </button></foreignObject>)}
  </svg>
  <div className={styles.controls}><button aria-label="缩小示例画布" onClick={view.zoomOut}>−</button><span>{view.zoomLabel}</span><button aria-label="放大示例画布" onClick={view.zoomIn}>＋</button><button onClick={view.fit}>居中显示</button></div>
  {view.active && <div className={styles.overlay} onClick={view.close}><section className={styles.dialog} role="dialog" aria-modal="true" aria-label={view.active.title} onClick={e => e.stopPropagation()} onKeyDown={view.onKeyDown}>
   <header><h2>{view.active.title}</h2><button autoFocus onClick={view.close}>关闭</button></header>
   {view.active.kind === 'image' && <img src={view.active.url} alt={view.active.title} />}
   {view.active.kind === 'video' && <LazyMedia key={view.active.url} url={view.active.url} label={view.active.title} />}
   {view.active.kind === 'audio' && <LazyMedia key={view.active.url} url={view.active.url} kind="audio" label={view.active.title} />}
   {view.active.text && <><h3>任务正文</h3><pre>{view.active.text}</pre></>}
   {view.active.instructions && <><h3>任务指令</h3><pre>{view.active.instructions}</pre></>}
   {view.active.output && <><h3>当前结果</h3><pre>{view.active.output}</pre></>}
  </section></div>}
 </div>
}

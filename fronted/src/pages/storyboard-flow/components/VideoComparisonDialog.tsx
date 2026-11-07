import type { CanvasDownloadBusy } from '../logic/canvasSaveFile'
import type { FlowEdge, FlowNode, NodeRun } from '../logic/types'
import { useVideoComparison } from '../logic/useVideoComparison'
import { useFlowDialog } from '../logic/useFlowDialog'
import type { CanvasSaveHandler } from '../logic/canvasSaveFile'
import FlowSelect from './FlowSelect'
import TextDifference from './TextDifference'
import styles from '../styles/videoComparison.module.css'
import dialogStyles from '../styles/workflowDialog.module.css'
import { mediaPosterUrl } from '../../../utils/mediaPreview'
interface Props { nodes: FlowNode[]; edges: FlowEdge[]; states: Record<string, NodeRun>; sourceId: string; onClose: () => void; onPrefer: (id: string) => void; onDownload: CanvasSaveHandler; downloadBusy?: CanvasDownloadBusy }
export default function VideoComparisonDialog({ nodes, edges, states, sourceId, onClose, onPrefer, onDownload, downloadBusy }: Props) {
  const { familyId, families, chooseFamily, left, choices, chooseLeft, setLeftVideo, onReady, onError, onTime, stop, right, rightChoices, chooseRight, setRightVideo, duration, error, togglePlayback, playing, time, seek, timeLabel, rows } = useVideoComparison(nodes, edges, states, sourceId)
  const { setDialogEl, onKeyDown, onOverlay } = useFlowDialog(onClose)
  return <div className={dialogStyles.overlay} onMouseDown={onOverlay}><section className={`${dialogStyles.dialog} ${dialogStyles.wide}`} role="dialog" aria-modal="true" aria-label="视频版本对比" tabIndex={-1} ref={setDialogEl} onKeyDown={onKeyDown}>
    <header><div><span className={dialogStyles.eyebrow}>选择你要保留的镜头</span><h2>视频版本对比</h2></div><button className={dialogStyles.close} aria-label="关闭视频版本对比" onClick={onClose}>×</button></header>
    <div className={dialogStyles.content}>
      <div className={styles.family}><span>版本系列</span><FlowSelect aria-label="选择视频版本系列" kind="model" value={familyId} options={families} onChange={chooseFamily} /></div>
      <div className={styles.players}>
        <section><FlowSelect aria-label="左侧视频版本" kind="model" value={left?.id ?? ''} options={choices} onChange={chooseLeft} />
          <div className={styles.player}>{left?.playable ? <video key={left.url} ref={setLeftVideo} poster={mediaPosterUrl(left.url, left.assetId)} controls controlsList="nodownload" muted playsInline preload="none" aria-label="左侧对比视频" onLoadedMetadata={onReady} onError={onError} onTimeUpdate={onTime} onEnded={stop} /> : <p>{left?.notice || '没有视频任务'}</p>}</div>
          {left && <div className={styles.caption}><span>{left.snapshotLabel}</span><button className={dialogStyles.button} disabled={!left.playable || downloadBusy?.(left.assetId)} onClick={() => onDownload(left)} aria-label="左侧视频另存为">另存为…</button><button className={dialogStyles.button} disabled={!left.playable || left.preferred} onClick={() => onPrefer(left!.id)}>{left.preferred ? '✓ 已采用' : '采用此版本'}</button></div>}
        </section>
        <section><FlowSelect aria-label="右侧视频版本" kind="model" value={right?.id ?? ''} options={rightChoices} onChange={chooseRight} />
          <div className={styles.player}>{right?.playable ? <video key={right.url} ref={setRightVideo} poster={mediaPosterUrl(right.url, right.assetId)} controls controlsList="nodownload" muted playsInline preload="none" aria-label="右侧对比视频" onLoadedMetadata={onReady} onError={onError} onEnded={stop} /> : <p>{right?.notice || '此系列暂无其他历史视频块；同一任务的多次结果可从卡片右上角查看'}</p>}</div>
          {right && <div className={styles.caption}><span>{right.snapshotLabel}</span><button className={dialogStyles.button} disabled={!right.playable || downloadBusy?.(right.assetId)} onClick={() => onDownload(right)} aria-label="右侧视频另存为">另存为…</button><button className={dialogStyles.button} disabled={!right.playable || right.preferred} onClick={() => onPrefer(right!.id)}>{right.preferred ? '✓ 已采用' : '采用此版本'}</button></div>}
        </section>
      </div>
      <div className={styles.playback}><button className={dialogStyles.button} disabled={!left?.playable || !right?.playable} onClick={togglePlayback}>{playing ? '暂停对比' : '同步播放'}</button><input type="range" aria-label="同步视频进度" min="0" max={duration} step="0.1" value={time} disabled={!duration} onChange={seek} /><span>{timeLabel}</span></div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {left && right && <><h3>参数差异</h3><div className={styles.tableWrap}><table><thead><tr><th>参数</th><th>{left.title}</th><th>{right.title}</th></tr></thead><tbody>{rows.map(row => <tr key={row.label} data-changed={row.changed}><th>{row.label}</th><td>{row.before}</td><td>{row.after}</td></tr>)}</tbody></table></div><h3>提示词差异</h3><TextDifference before={left.prompt} after={right.prompt} beforeLabel={left.title} afterLabel={right.title} /></>}
    </div>
    <footer><span className={dialogStyles.hint}>同步播放以较短视频时长为准，默认静音；采用标记不会触发生成。</span><button className={dialogStyles.button} onClick={onClose}>完成</button></footer>
  </section></div>
}

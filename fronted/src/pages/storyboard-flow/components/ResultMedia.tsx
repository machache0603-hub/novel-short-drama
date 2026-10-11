import type { NodeResult } from '../logic/nodeResults'
import { useResultMedia } from '../logic/useResultMedia'
import styles from '../styles/nodeResults.module.css'
interface Props { result: NodeResult; current: boolean; disabled: boolean; onAdopt: () => void; onClose: () => void }
export default function ResultMedia({ result, current, disabled, onAdopt, onClose }: Props) {
 const { setVideoEl, playing, muted, time, duration, timeLabel, error, play, toggleMuted, sync, seek, failed } = useResultMedia()
 return <div className={styles.mediaFrame}>
  {result.mime?.startsWith('video/') ? <video ref={setVideoEl} src={result.url} playsInline muted preload="metadata" onTimeUpdate={sync} onLoadedMetadata={sync} onPlay={sync} onPause={sync} onEnded={sync} onError={failed} onClick={play} aria-label="生成的视频"/> : <img src={result.url} alt="生成的图片" onError={failed}/>}
  <button className={`${styles.adopt} ${current ? styles.current : ''}`} role="checkbox" aria-checked={current} aria-label={current ? '已采用为当前结果' : '采用为当前结果'} disabled={disabled || current} onClick={onAdopt}>{current ? (result.mime?.startsWith('video/') ? '当前视频' : '当前图片') : <><span className={styles.checkCircle}/>设为当前</>}</button>
  <div className={styles.mediaTools}>
   <a href={result.url} download aria-label="下载当前结果" title="下载"><svg viewBox="0 0 20 20"><path d="M10 2v11m-4-4 4 4 4-4M3 14v3h14v-3"/></svg></a>
   <button onClick={onClose} aria-label="收起生成结果" title="收起"><svg viewBox="0 0 20 20"><path d="m3 3 5 5m-5 0h5V3m9 14-5-5m5 0h-5v5"/></svg></button>
  </div>
  {result.mime?.startsWith('video/') && <div className={styles.playback}>
   <input type="range" min="0" max={duration || 1} step="0.1" value={time} onChange={e=>seek(e.target.value)} aria-label="播放进度" disabled={!duration}/>
   <button className={styles.playButton} onClick={play} aria-label={playing ? '暂停视频' : '播放视频'}><span aria-hidden="true">{playing ? 'Ⅱ' : '▶'}</span><span>{timeLabel}</span></button>
   <span className={styles.spacer}/><button onClick={toggleMuted} aria-label={muted ? '开启声音' : '静音'} title={muted ? '开启声音' : '静音'}><svg viewBox="0 0 20 20"><path d="M3 8h3l4-4v12l-4-4H3z"/>{muted ? <path d="m13 7 5 6m0-6-5 6"/> : <path d="M13 6q5 4 0 8"/>}</svg></button>
  </div>}
  {error && <p className={styles.mediaError} role="status">{error}</p>}
 </div>
}

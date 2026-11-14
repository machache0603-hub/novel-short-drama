import type { NodeMedia } from '../logic/types'
import type { NodeBox } from '../logic/graph'
import { stopVideoControlEvent, useCanvasVideoPlayer } from '../logic/useCanvasVideoPlayer'
import styles from '../styles/canvasVideoPlayer.module.css'

interface Props { media: NodeMedia; canvasBox?: NodeBox }
export default function CanvasVideoPlayer({ media, canvasBox }: Props) {
  const {
    poster, setFrameEl, setVideoEl, playing, waiting, muted, fullscreen, error, duration, progress, canSeek,
    time, totalTime, timeDescription, togglePlayback, toggleMute, toggleFullscreen, seek,
    onPlay, onPause, onMetadata, onTimeUpdate, onReady, onWaiting, onError, onVolumeChange, onFrameMouseDown,
  } = useCanvasVideoPlayer(media, canvasBox)
  return <div className={styles.player} ref={setFrameEl} data-canvas-video-player data-playing={playing} onMouseDown={onFrameMouseDown} onDoubleClick={onFrameMouseDown}>
    <video className={styles.video} ref={setVideoEl} data-canvas-video poster={poster} aria-label={media.name} preload="none" playsInline muted={muted} draggable={false}
      onLoadedMetadata={onMetadata} onDurationChange={onMetadata} onTimeUpdate={onTimeUpdate} onPlay={onPlay} onPause={onPause} onEnded={onPause}
      onPlaying={onReady} onCanPlay={onReady} onWaiting={onWaiting} onError={onError} onVolumeChange={onVolumeChange} />
    {(waiting || error) && <div className={styles.message} role="status">{error || '缓冲中…'}</div>}
    <div className={styles.controls} role="toolbar" aria-label="视频播放控制" data-scroll="true" onMouseDown={stopVideoControlEvent} onPointerDown={stopVideoControlEvent} onClick={stopVideoControlEvent} onDoubleClick={stopVideoControlEvent} onKeyDown={stopVideoControlEvent}>
      <div className={styles.seek}>
        <progress max={duration || 1} value={progress} aria-hidden="true" />
        <input type="range" min={0} max={duration || 1} step="0.01" value={progress} disabled={!canSeek} aria-label="播放进度" aria-valuetext={timeDescription} onChange={seek} />
      </div>
      <div className={styles.buttons}>
        <button type="button" aria-label={playing ? '暂停视频' : '播放视频'} title={playing ? '暂停' : '播放'} onClick={togglePlayback}>
          <svg viewBox="0 0 20 20" aria-hidden="true">{playing ? <path d="M6 4v12M14 4v12" /> : <path className={styles.playIcon} d="m6 3 11 7-11 7Z" />}</svg>
        </button>
        <span className={styles.time} aria-hidden="true">{time} / {totalTime}</span>
        <button type="button" aria-label={muted ? '开启视频声音' : '静音视频'} title={muted ? '开启声音' : '静音'} onClick={toggleMute}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 6 5 8H2v4h3l3 2Z" />{muted ? <path d="m12 7 6 6m0-6-6 6" /> : <path d="M12 7a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12" />}</svg>
        </button>
        <button type="button" aria-label={fullscreen ? '退出视频全屏' : '视频全屏'} title={fullscreen ? '退出全屏' : '全屏'} onClick={toggleFullscreen}>
          <svg viewBox="0 0 20 20" aria-hidden="true">{fullscreen ? <path d="M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4" /> : <path d="M7 3H3v4m10-4h4v4M3 13v4h4m6 0h4v-4" />}</svg>
        </button>
      </div>
    </div>
  </div>
}

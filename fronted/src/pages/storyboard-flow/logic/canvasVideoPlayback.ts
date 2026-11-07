export { claimMediaPlayback as claimCanvasVideo, releaseMediaPlayback as releaseCanvasVideo, pauseMediaPlayback as pauseCanvasVideo } from '../../../utils/mediaPlayback'

export function videoTime(value: number) {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// Keep only one inline video audible/decoding at a time. A detached player
// releases itself, so this does not retain nodes from a previous canvas.
let activeVideo: HTMLVideoElement | null = null

export function claimCanvasVideo(video: HTMLVideoElement) {
  if (activeVideo && activeVideo !== video) activeVideo.pause()
  activeVideo = video
}

export function releaseCanvasVideo(video: HTMLVideoElement) {
  if (activeVideo === video) activeVideo = null
}

export function pauseCanvasVideo() {
  activeVideo?.pause()
  activeVideo = null
}

export function videoTime(value: number) {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

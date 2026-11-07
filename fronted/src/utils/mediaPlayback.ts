// Shared by inline cards and modal players. Keep no detached DOM references.
let activeMedia: HTMLMediaElement | null = null

export function claimMediaPlayback(media: HTMLMediaElement) {
  if (activeMedia && activeMedia !== media) activeMedia.pause()
  activeMedia = media
}

export function releaseMediaPlayback(media: HTMLMediaElement) {
  if (activeMedia === media) activeMedia = null
}

export function pauseMediaPlayback() {
  activeMedia?.pause()
  activeMedia = null
}

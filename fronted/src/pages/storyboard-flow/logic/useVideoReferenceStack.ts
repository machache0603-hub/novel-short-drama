import type { VideoReference } from './videoModes'

export function referenceStackItems(refs: VideoReference[]) {
  return refs.map((ref, index) => ({
    ref, index,
    canMoveBack: ref.own && !!refs[index - 1]?.own,
    canMoveForward: ref.own && !!refs[index + 1]?.own,
  }))
}

export function useVideoReferenceStack(refs: VideoReference[]) {
  return { items: referenceStackItems(refs) }
}

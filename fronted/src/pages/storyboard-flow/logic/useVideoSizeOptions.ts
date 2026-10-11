import { useId } from 'react'
import type { VideoParameterOption } from './useVideoParameterSelect'
export function useVideoSizeOptions(resolutions: VideoParameterOption[]) {
  const id = useId()
  return { resolutions, ratioName: `${id}-ratio`, resolutionName: `${id}-resolution` }
}

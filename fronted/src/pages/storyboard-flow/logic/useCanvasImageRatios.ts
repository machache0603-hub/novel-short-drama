import { useCallback, useEffect, useRef, useState } from 'react'
import type { Size } from './graph'
import { mergeImageRatios } from './canvasImageRatios'

export function useCanvasImageRatios() {
  const [imageSizes, setImageSizes] = useState<ReadonlyMap<string, Size>>(() => new Map())
  const pending = useRef(new Map<string, Size>())
  const frame = useRef(0)
  const onImageSize = useCallback((assetId: string, width: number, height: number) => {
    if (!assetId || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
    pending.current.set(assetId, { width, height })
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const batch = pending.current
      pending.current = new Map()
      setImageSizes(previous => mergeImageRatios(previous, batch))
    })
  }, [])
  useEffect(() => () => { cancelAnimationFrame(frame.current); pending.current.clear() }, [])
  return { imageSizes, onImageSize }
}

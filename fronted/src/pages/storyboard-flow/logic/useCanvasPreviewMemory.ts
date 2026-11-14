import { createContext, useEffect, useMemo } from 'react'
import { mediaCacheOwner } from '../../../utils/mediaCache'
import { createCanvasPreviewMemory } from './canvasPreviewMemory'

export const CanvasPreviewMemoryContext = createContext<ReturnType<typeof createCanvasPreviewMemory> | undefined>(undefined)

export function useCanvasPreviewMemory(workflowId: string) {
  const scope = `${mediaCacheOwner() ?? 'view'}:${workflowId}`
  const memory = useMemo(() => createCanvasPreviewMemory(scope), [scope])
  useEffect(() => () => memory.clear(), [memory])
  return memory
}

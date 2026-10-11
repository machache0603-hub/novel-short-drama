import { useCallback, useRef } from 'react'
import { alignmentGuidePath, type AlignmentGuide } from './nodeAlignment'

// 与节点位移共用一帧更新，不在 mousemove 中触发整个工作流 React 渲染。
export function useAlignmentGuides() {
  const paths = useRef<SVGPathElement[]>([])
  const setAlignmentEl = useCallback((element: SVGSVGElement | null) => {
    paths.current = element ? Array.from(element.querySelectorAll('path')) : []
  }, [])
  const drawAlignmentGuides = useCallback((guides: AlignmentGuide[]) => {
    for (const path of paths.current) {
      const guide = guides.find((item) => item.axis === path.dataset.alignmentAxis)
      path.setAttribute('d', guide ? alignmentGuidePath(guide) : '')
    }
  }, [])
  const clearAlignmentGuides = useCallback(() => {
    for (const path of paths.current) path.setAttribute('d', '')
  }, [])
  return { setAlignmentEl, drawAlignmentGuides, clearAlignmentGuides }
}

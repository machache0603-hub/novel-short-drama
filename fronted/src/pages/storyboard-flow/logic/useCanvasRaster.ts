import { useLayoutEffect, useEffect, useRef, type MouseEvent } from 'react'
import type { EdgeView, NodeView } from './types'
import type { CanvasActions } from './useNodeCard'
import type { CanvasViewport } from './canvasWindow'
import type { NodeBox } from './graph'
import { useStableEvent } from './useStableEvent'

interface Options { active: boolean; nodes: NodeView[]; edges: EdgeView[]; matched: Set<string>; actions: CanvasActions }
interface Geometry { boxes: Map<string, NodeBox>; routes: { d: string }[] }
export function hitRasterNode(nodes: NodeView[], x: number, y: number, boxes?: Map<string, NodeBox>) {
  // 选中节点位于普通节点之上，与 DOM 的层级一致。
  for (const selected of [true, false]) for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i], box = boxes?.get(node.id) ?? node
    if (node.selected === selected && x >= box.x && x <= box.x + (box.width ?? node.width) && y >= box.y && y <= box.y + (box.height ?? node.height)) return node
  }
}

// 极小倍率只绘制一个有界屏幕画布。隐藏 DOM 保留已经解码的图片，返回时不重建。
export function useCanvasRaster(options: Options) {
  const canvas = useRef<HTMLCanvasElement | null>(null), wrap = useRef<HTMLElement | null>(null)
  const view = useRef<CanvasViewport | undefined>(undefined), geometry = useRef<Geometry | undefined>(undefined)
  const images = useRef(new Map<string, HTMLImageElement>()), paths = useRef(new Map<string, Path2D>())
  const cleanup = useRef<(() => void) | undefined>(undefined)
  const refreshFrame = useRef(0)
  const colors = useRef({ surface: '#202020', line: '#777', text: '#aaa', accent: '#4f9990', amber: '#ca9942', red: '#df7861', green: '#76a87c' })
  const paint = useStableEvent(() => {
    const el = canvas.current, v = view.current, container = wrap.current
    if (!el || !container || !v || !options.active) return
    const width = Math.round(v.width * v.zoom), height = Math.round(v.height * v.zoom), dpr = window.devicePixelRatio || 1
    const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr)
    if (el.width !== pixelWidth || el.height !== pixelHeight) { el.width = pixelWidth; el.height = pixelHeight }
    el.style.width = `${width}px`; el.style.height = `${height}px`
    el.style.transform = `translate(${v.x}px, ${v.y}px) scale(${1 / v.zoom})`
    const ctx = el.getContext('2d')
    if (!ctx) return
    ctx.resetTransform(); ctx.clearRect(0, 0, pixelWidth, pixelHeight)
    ctx.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, -v.x * dpr * v.zoom, -v.y * dpr * v.zoom)
    const palette = colors.current
    for (let i = 0; i < options.edges.length; i++) {
      const edge = options.edges[i]
      if (edge.hidden) continue
      const d = geometry.current?.routes[i]?.d ?? edge.d
      let path = paths.current.get(d)
      if (!path) { path = new Path2D(d); paths.current.set(d, path) }
      ctx.strokeStyle = edge.selected ? palette.red : edge.kind === 'active' ? palette.amber : edge.kind === 'done' ? palette.accent : palette.line
      ctx.lineWidth = 0.8 / v.zoom; ctx.globalAlpha = .65; ctx.stroke(path)
    }
    if (paths.current.size > options.edges.length * 3 + 100) paths.current.clear()
    ctx.globalAlpha = 1
    for (const selected of [false, true]) for (const node of options.nodes) {
      if (node.selected !== selected) continue
      const box = geometry.current?.boxes.get(node.id) ?? node, w = box.width ?? node.width, h = box.height ?? node.height
      if (box.x + w < v.x || box.y + h < v.y || box.x > v.x + v.width || box.y > v.y + v.height) continue
      ctx.fillStyle = palette.surface
      ctx.beginPath(); ctx.roundRect(box.x, box.y, w, h, 5); ctx.fill()
      const image = images.current.get(node.id)
      if (image?.isConnected && image.complete && image.naturalWidth) {
        ctx.save(); ctx.clip(); ctx.drawImage(image, box.x + 1, box.y + 1, w - 2, h - 2); ctx.restore()
      } else {
        ctx.fillStyle = node.role === 'image' ? palette.accent : node.role === 'video' ? palette.amber : palette.line
        ctx.globalAlpha = .3; ctx.fillRect(box.x + 1, box.y + 1, w - 2, h - 2); ctx.globalAlpha = 1
      }
      if (node.selected || options.matched.has(node.id)) {
        ctx.strokeStyle = options.matched.has(node.id) ? palette.amber : palette.accent
        ctx.lineWidth = 2 / v.zoom; ctx.strokeRect(box.x, box.y, w, h)
      }
      ctx.fillStyle = palette.text; ctx.font = '10px sans-serif'; ctx.fillText(node.title, box.x, box.y - 7, w)
      ctx.fillStyle = node.statusCls === 'stFailed' ? palette.red : node.statusCls === 'stDone' ? palette.green : node.statusCls === 'stRunning' || node.statusCls === 'stQueued' ? palette.amber : palette.line
      ctx.fillRect(box.x + w - 14, box.y + 4, 10, 10)
    }
  })
  const refreshImages = useStableEvent(() => {
    images.current.clear()
    wrap.current?.querySelectorAll<HTMLImageElement>('[data-node-id] img').forEach(image => {
      if (image.complete && image.naturalWidth) images.current.set(image.closest<HTMLElement>('[data-node-id]')!.dataset.nodeId!, image)
    })
  })
  const refreshTheme = useStableEvent(() => {
    if (!wrap.current) return
    const css = getComputedStyle(wrap.current)
    for (const key of Object.keys(colors.current) as (keyof typeof colors.current)[]) {
      const token = key === 'text' ? 'ink-2' : key === 'line' ? 'ink-3' : key
      const value = css.getPropertyValue(`--${token}`).trim()
      if (value && CSS.supports('color', value)) colors.current[key] = value
    }
    paint()
  })
  const onLoad = useStableEvent(() => {
    if (!options.active || refreshFrame.current) return
    refreshFrame.current = requestAnimationFrame(() => { refreshFrame.current = 0; refreshImages(); paint() })
  })
  const setRasterEl = useStableEvent((el: HTMLCanvasElement | null) => {
    cleanup.current?.(); canvas.current = el; wrap.current = el?.closest('[data-canvas-connecting]') ?? null
    const container = wrap.current
    if (!el || !container) return
    const onView = (event: Event) => { view.current = (event as CustomEvent<CanvasViewport>).detail; paint() }
    const onGeometry = (event: Event) => { geometry.current = (event as CustomEvent<Geometry>).detail; paint() }
    container.addEventListener('flowviewport', onView); container.addEventListener('flowgeometrypaint', onGeometry); container.addEventListener('load', onLoad, true)
    const theme = new MutationObserver(refreshTheme); theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    refreshTheme()
    cleanup.current = () => { container.removeEventListener('flowviewport', onView); container.removeEventListener('flowgeometrypaint', onGeometry); container.removeEventListener('load', onLoad, true); theme.disconnect(); images.current.clear(); paths.current.clear() }
  })
  useLayoutEffect(() => { geometry.current = undefined; if (options.active) { refreshImages(); refreshTheme(); paint() } }, [options.active, options.nodes, options.edges, options.matched, refreshImages, refreshTheme, paint])
  useEffect(() => {
    if (!options.active || !wrap.current) return
    // 预览被删除/拒绝或更换时，不能继续绘制已经脱离 DOM 的旧图片。
    const observer = new MutationObserver(onLoad)
    observer.observe(wrap.current, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
    return () => observer.disconnect()
  }, [options.active, onLoad])
  useEffect(() => () => { cleanup.current?.(); cancelAnimationFrame(refreshFrame.current) }, [])
  const hit = useStableEvent((event: MouseEvent) => {
    if (!options.active || !wrap.current || !view.current || (event.target instanceof Element && event.target.closest('button, input, textarea, select, [role="toolbar"], [data-canvas-navigation]'))) return
    const bounds = wrap.current.getBoundingClientRect(), v = view.current
    return hitRasterNode(options.nodes, (event.clientX - bounds.left) / v.zoom + v.x, (event.clientY - bounds.top) / v.zoom + v.y, geometry.current?.boxes)
  })
  const onRasterMouseDown = useStableEvent((event: MouseEvent) => { const node = hit(event); if (node) options.actions.onNodeMouseDown(event, node.id) })
  const onRasterContextMenu = useStableEvent((event: MouseEvent) => { const node = hit(event); if (node) options.actions.onNodeContextMenu(event, node.id) })
  const onRasterDoubleClick = useStableEvent((event: MouseEvent) => { const node = hit(event); if (node && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.stopPropagation(); options.actions.onNodeDoubleClick(node.id) } })
  return { setRasterEl, onRasterMouseDown, onRasterContextMenu, onRasterDoubleClick }
}

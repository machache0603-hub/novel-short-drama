import { useRef, useState, type KeyboardEvent } from 'react'
import { assetPreviewUrl } from '../../../api/asset'
import type { FlowController } from './useStoryboardFlow'
import { currentImage } from './imageTask'

export function useReferenceAddMenu(flow: FlowController, nodeId: string, onUpload: () => void, onAsset: () => void, frame?: 'firstFrameAssetId' | 'lastFrameAssetId') {
  const [canvas, setCanvas] = useState(false)
  const menu = useRef<HTMLDetailsElement | null>(null)
  const candidates = flow.nodes.filter(node => node.id !== nodeId && node.role === 'image').flatMap(node => {
    const image = currentImage(node)
    return image ? [{ nodeId: node.id, title: node.title, name: image.attachment.name, url: assetPreviewUrl(image.attachment.assetId) }] : []
  })
  function setMenuEl(el: HTMLDetailsElement | null) { menu.current = el }
  function close() { if (menu.current) menu.current.open = false }
  function upload() { close(); onUpload() }
  function asset() { close(); onAsset() }
  function showCanvas() { setCanvas(true) }
  function reset() { setCanvas(false) }
  function select(sourceId: string) { if (flow.addCanvasReference(nodeId, sourceId, frame)) close() }
  function onKeyDown(event: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    if (menu.current) menu.current.open = true
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
    items[index]?.focus()
  }
  return { canvas, candidates, setMenuEl, upload, asset, showCanvas, reset, select, onKeyDown }
}

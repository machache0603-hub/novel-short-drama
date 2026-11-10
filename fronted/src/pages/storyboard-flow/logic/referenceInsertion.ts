import { mentionQueryInEditor, refHtmlToText } from './refInput'

interface Boundary { path: number[]; offset: number }
export interface ReferenceInsertion { root: HTMLElement; text: string; visibleText: string; start: Boundary; end: Boundary }

// The asset dialog owns focus while open. Keep offsets as well as text, rather
// than a live Range which React/DOM updates can silently move to another spot.
// DOM paths also distinguish the end of a line from the start of the next one.
export function captureReferenceInsertion(root: HTMLElement): ReferenceInsertion | null {
  const selection = window.getSelection()
  if (!selection?.rangeCount || !root.contains(selection.anchorNode)) return null
  const range = selection.getRangeAt(0).cloneRange()
  if (!root.contains(range.endContainer)) return null
  const hit = mentionQueryInEditor(root)
  if (hit) { range.setStart(hit.node, hit.at); range.setEnd(hit.node, hit.end) }
  const boundary = (node: Node, offset: number): Boundary => {
    const path: number[] = []
    while (node !== root && node.parentNode) {
      path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node))
      node = node.parentNode
    }
    return { path, offset }
  }
  return { root, text: refHtmlToText(root), visibleText: root.textContent ?? '', start: boundary(range.startContainer, range.startOffset), end: boundary(range.endContainer, range.endOffset) }
}

export function restoreReferenceInsertion(saved: ReferenceInsertion, cancel = false): boolean {
  const { root } = saved
  if (!root.isConnected || refHtmlToText(root) !== saved.text || root.textContent !== saved.visibleText) return false
  const point = ({ path, offset }: Boundary): [Node, number] | null => {
    let node: Node | undefined = root
    for (const index of path) node = node?.childNodes[index]
    return node && offset <= (node instanceof Text ? node.length : node.childNodes.length) ? [node, offset] : null
  }
  const start = point(cancel ? saved.end : saved.start), end = point(saved.end)
  if (!start || !end) return false
  const range = document.createRange()
  range.setStart(...start)
  range.setEnd(...end)
  root.focus({ preventScroll: true })
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  return !!selection
}

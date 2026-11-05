import { routeWorkflowEdges } from './edgeRouting'
import { imageNodeSize, type NodeBox, type Size } from './graph'
import { currentImage } from './imageTask'
import { nodePortViews } from './nodePorts'
import type { FlowEdge, FlowGroup, FlowNode } from './types'
import { collapsedGroupIndex, groupViews } from './workflowGroups'

// Routing depends on geometry, not selection, run status or editor visibility.
export function canvasNodeBoxes(nodes: readonly FlowNode[], imageSizes: ReadonlyMap<string, Size>): Map<string, NodeBox> {
  return new Map(nodes.map(node => {
    const size = node.role === 'image' ? imageNodeSize(imageSizes.get(currentImage(node)?.attachment.assetId ?? '')) : imageNodeSize()
    return [node.id, { x: node.x, y: node.y, ...size, ...nodePortViews(node, size) }]
  }))
}

export function routeCanvasEdges(edges: readonly FlowEdge[], boxes: ReadonlyMap<string, NodeBox>, groups: readonly FlowGroup[] = []) {
  const folded = collapsedGroupIndex(groupViews([...groups], Array.from(boxes, ([id, box]) => ({ ...box, id }))))
  const displayed = folded.size ? new Map(Array.from(boxes, ([id, box]) => [id, folded.get(id) ?? box])) : boxes
  const hidden = edges.map(edge => !!folded.get(edge.from) && folded.get(edge.from) === folded.get(edge.to))
  const visible = folded.size ? edges.map((edge, index) => hidden[index] ? { ...edge, from: '', to: '' } : edge) : edges
  return routeWorkflowEdges(visible, displayed).map((route, index) => ({ ...route, hidden: hidden[index] }))
}

export function canvasFitBoxes(boxes: ReadonlyMap<string, NodeBox>, routes: ReturnType<typeof routeCanvasEdges>): NodeBox[] {
  return [...boxes.values(), ...routes.flatMap(route => route.bounds && !route.hidden ? [{
    x: route.bounds.left, y: route.bounds.top,
    width: route.bounds.right - route.bounds.left, height: route.bounds.bottom - route.bounds.top,
  }] : [])]
}

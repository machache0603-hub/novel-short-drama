import { ApiError } from '../../../api/http'
import type { ApiCanvasSaveResult } from '../../../api/workflow'
import type { CanvasSaveSnapshot } from './canvasSaveSession'
import type { FlowNode } from './types'
import { missingImageSelection, repairCanvasImageSelections, savedImageSelectionNodes } from './imageSelectionRepair'
import { applySavedNodeRevisions } from './nodeSaveRevisions'

interface Persistence {
  save: (snapshot: CanvasSaveSnapshot) => Promise<ApiCanvasSaveResult | null>
  read: () => Promise<FlowNode[]>
  current: () => boolean
}

// 最多一次只读核对、一次修复后的保存；其他错误不进入这条恢复路径。
export async function saveCanvasWithImageRecovery(snapshot: CanvasSaveSnapshot, persistence: Persistence) {
  try {
    const result = await persistence.save(snapshot)
    const nodes = applySavedNodeRevisions(savedImageSelectionNodes(snapshot.nodes, result?.imageRepairs), result?.revisions)
    return nodes === snapshot.nodes ? snapshot : { ...snapshot, nodes }
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 60023 || !persistence.current() || !snapshot.nodes.some(missingImageSelection)) throw error
    let stored: FlowNode[]
    try { stored = await persistence.read() } catch { throw error }
    if (!persistence.current()) throw error
    const nodes = repairCanvasImageSelections(snapshot.nodes, stored)
    if (nodes === snapshot.nodes) throw error
    const repaired = { ...snapshot, nodes }
    const result = await persistence.save(repaired)
    const saved = applySavedNodeRevisions(savedImageSelectionNodes(repaired.nodes, result?.imageRepairs), result?.revisions)
    return saved === repaired.nodes ? repaired : { ...repaired, nodes: saved }
  }
}

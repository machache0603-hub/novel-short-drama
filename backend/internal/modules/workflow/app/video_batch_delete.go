package app

import (
	"slices"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
)

const deletedBatchItemMessage = "任务块已删除，已取消此项"

func batchItemTerminal(status string) bool {
	return slices.Contains([]string{"done", "failed", "cancelled"}, status)
}

// stopDeletedBatchItems 在保存删除任务块时为当前批次中的对应项落盘结束意图。
// 只处理本次请求明确删除（deletedNodeIds）且最终确实不在画布上的节点，
// 过期页面的自动保存不会误停批次。其余项保持原状态继续。
// 返回值 runs 为普通批次中仍需停止本站等待的运行编号，须在释放工作流锁后停止。
func stopDeletedBatchItems(r *repository.VideoBatchRecord, deleted []string, kept []NodeDTO) (changed bool, runs []string) {
	if r == nil || len(deleted) == 0 {
		return false, nil
	}
	present := make(map[string]bool, len(kept))
	for _, n := range kept {
		present[n.ID] = true
	}
	gone := map[string]bool{}
	for _, id := range deleted {
		if !present[id] {
			gone[id] = true
		}
	}
	for i := range r.Batch.Items {
		item := &r.Batch.Items[i]
		if !gone[item.NodeID] || batchItemTerminal(item.Status) {
			continue
		}
		if r.Batch.Mode == browserBatchMode {
			// 与单项取消相同的持久意图：未提交项取消，已提交项结束本站等待；
			// 批次监视器负责停止原浏览器任务、释放预占，不重新生成。
			if !item.StopRequested {
				item.StopRequested = true
				changed = true
			}
			continue
		}
		switch item.Status {
		case "queued":
			item.Status, item.Message = "cancelled", deletedBatchItemMessage
			changed = true
		case "running", "dispatching":
			if item.RunID != "" {
				runs = append(runs, item.RunID)
			}
		}
	}
	if !changed {
		return false, runs
	}
	if r.Batch.Mode != browserBatchMode && !slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool { return !batchItemTerminal(i.Status) }) {
		r.Batch.Status, r.Batch.Message = "done", "批次已结束，请查看各任务结果"
		if !slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool { return i.Status != "cancelled" }) {
			r.Batch.Status, r.Batch.Message = "cancelled", "本批任务已全部取消"
		}
	}
	r.Batch.Version++
	return true, runs
}

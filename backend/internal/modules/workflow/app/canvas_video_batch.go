package app

import (
	"context"
	"reflect"
	"slices"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

const canvasBatchMode = "canvas_protocol_batch"

func (s *service) checkCanvasBatchDevice(ctx context.Context, ref string) error {
	device, ok := canvasModel(ref)
	if !ok {
		return batchError("画布协议模型无效")
	}
	devices, err := s.CanvasVideoDevices(ctx)
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(devices, func(d domain.CanvasVideoDevice) bool {
		return d.ID == device && canvasConnectionState(d) == "active" && d.SchedulerVersion >= 1
	}) {
		return batchError("请更新并保持 DB3/DB4 客户端在线，启用批量任务能力")
	}
	return nil
}

// 调用方持有工作流锁。每项先记录运行编号，再创建本站任务，重启只核对原编号。
func (s *service) advanceCanvasVideoBatch(ctx context.Context, f workflowFile) (bool, error) {
	canvasMu := s.canvasUserMutex(ctx)
	r := f.VideoBatch
	before := *copyBatch(r)
	if stopOrphanedBatchItems(f) {
		r.Batch.Version++
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return true, err
	}
	for i := range r.Batch.Items {
		item := &r.Batch.Items[i]
		if item.StopRequested && !batchItemTerminal(item.Status) {
			if item.RunID != "" {
				if err := s.stopCanvasVideoLocked(ctx, f.Workflow.ID, item.RunID); err != nil {
					return true, err
				}
			}
			item.Status, item.Message = "cancelled", "已结束此项等待；已提交生成不会因此撤回"
			continue
		}
		if item.RunID == "" || batchItemTerminal(item.Status) {
			continue
		}
		canvasMu.Lock()
		state, loadErr := s.loadCanvasState(ctx, u.ID)
		index := canvasJobIndex(state, item.RunID, "")
		if loadErr == nil && index >= 0 {
			j := state.Jobs[index]
			item.Progress = canvasJobProgress(j)
			item.Submitted = j.WriteGrants["exec_intent"]
			item.Message = canvasReasons[j.Reason]
			switch {
			case canvasTerminal(j) && j.Published:
				item.Status = map[string]string{"done": "done", "failed": "failed", "stopped": "cancelled"}[j.Phase]
			case j.Phase == "attention" || j.Phase == "review":
				item.Status = j.Phase
			case j.Phase == "queued":
				item.Status, item.Message = "preparing", "等待可用会话"
			default:
				item.Status = "running"
			}
		} else if loadErr == nil {
			item.Status, item.Message = "review", "原任务记录待核对，不会自动重新生成"
		}
		canvasMu.Unlock()
		if loadErr != nil {
			return true, loadErr
		}
	}
	latest, err := s.loadDefinition(ctx, f.Workflow.ID)
	if err != nil {
		return true, err
	}
	latest.VideoBatch = r
	f = latest
	if r.Batch.Status == "running" {
		for i := range r.Batch.Items {
			item := &r.Batch.Items[i]
			if item.StopRequested || item.Status != "queued" {
				continue
			}
			models, e := s.videoBatchModels(ctx)
			var node NodeDTO
			var hash string
			if e == nil {
				node, hash, e = s.validateBatchNode(ctx, f, item.NodeID, models)
			}
			if e != nil || hash != r.Fingerprints[item.NodeID] {
				r.Batch.Status, r.Batch.Message = "paused", "排队任务的内容已变化，请核对后取消剩余并重新提交"
				break
			}
			device, _ := canvasModel(node.Model)
			canvasMu.Lock()
			connectionState, stateErr := s.loadCanvasState(ctx, u.ID)
			canvasMu.Unlock()
			if stateErr != nil {
				return true, stateErr
			}
			if !canvasConnectionAccepts(connectionState, device) {
				r.Batch.Status, r.Batch.Message = "paused", "执行连接已暂停或解除，后续任务保持暂停"
				break
			}
			intent := batchRunIntent{BatchID: r.Batch.ID, RunID: "cv_" + randHex(16)}
			item.Status, item.RunID = "dispatching", intent.RunID
			r.Batch.Version++
			if e = s.storeDefinition(ctx, f); e != nil {
				return true, e
			}
			if _, e = s.startCanvasVideo(context.WithValue(ctx, batchRunKey{}, intent), f, node, nil); e != nil {
				r.Batch.Status, r.Batch.Message = "paused", "此项受理需要检查，已保留原运行编号"
				item.Status, item.Message = "review", r.Batch.Message
			} else {
				item.Status = "running"
			}
			if tick, ok := ctx.Value(batchTickKey{}).(*batchTick); ok {
				tick.dispatchPending = true
			}
			break
		}
	}
	unfinished, attention := false, false
	for _, item := range r.Batch.Items {
		unfinished = unfinished || !batchItemTerminal(item.Status)
		attention = attention || item.Status == "review" || item.Status == "attention"
	}
	if !unfinished && r.Batch.Status != "cancelled" {
		r.Batch.Status, r.Batch.Message = "done", "批次已结束，请查看各任务结果"
		if !slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool { return i.Status != "cancelled" }) {
			r.Batch.Status, r.Batch.Message = "cancelled", "本批任务已全部取消"
		}
	}
	if attention && !slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool { return i.Status == "queued" || i.Status == "running" }) && r.Batch.Status == "running" {
		r.Batch.Status, r.Batch.Message = "paused", "部分任务需要核对；其他任务的原结果已保留"
	}
	if !reflect.DeepEqual(before, r.Batch) {
		r.Batch.Version++
		// 发布原任务可能已更新工作流结果；只合并本次批次状态，避免覆盖成片。
		latest, e := s.loadDefinition(ctx, f.Workflow.ID)
		if e != nil {
			return true, e
		}
		latest.VideoBatch = r
		if e = s.storeDefinition(ctx, latest); e != nil {
			return true, e
		}
	}
	return unfinished && (r.Batch.Status == "running" || slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool {
		return i.Status == "running" || i.StopRequested && !batchItemTerminal(i.Status)
	})), nil
}

func (s *service) controlCanvasVideoBatch(ctx context.Context, f workflowFile, req domain.VideoBatchAction, user ctxutil.User) (*domain.VideoBatchDTO, error) {
	canvasMu := &s.canvasAccount(user.ID).mu
	r := f.VideoBatch
	canvasMu.Lock()
	state, loadErr := s.loadCanvasState(ctx, user.ID)
	if loadErr != nil {
		canvasMu.Unlock()
		return nil, loadErr
	}
	for i := range r.Batch.Items {
		if index := canvasJobIndex(state, r.Batch.Items[i].RunID, ""); index >= 0 {
			r.Batch.Items[i].Submitted = state.Jobs[index].WriteGrants["exec_intent"]
		}
	}
	canvasMu.Unlock()
	switch req.Action {
	case "pause":
		if r.Batch.Status == "running" {
			r.Batch.Status, r.Batch.Message = "paused", "已暂停后续提交，已受理任务继续回传"
		}
	case "cancel":
		r.Batch.Status, r.Batch.Message = "cancelled", "已取消未提交项，已受理任务继续回传"
		for i := range r.Batch.Items {
			if !r.Batch.Items[i].Submitted && !batchItemTerminal(r.Batch.Items[i].Status) {
				r.Batch.Items[i].StopRequested = true
			}
		}
	case "stop-item":
		i := slices.IndexFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool { return i.NodeID == req.NodeID })
		if i < 0 {
			return nil, batchError("此任务不在原批次中")
		}
		if !batchItemTerminal(r.Batch.Items[i].Status) {
			r.Batch.Items[i].StopRequested = true
		}
	case "resume":
		if r.Batch.Status != "paused" {
			return copyBatch(r), nil
		}
		for _, j := range state.Jobs {
			if j.BatchID == r.Batch.ID && (j.Phase == "attention" || j.Phase == "review") && j.ResultWriteIntent && j.ResultAssetID == "" {
				return nil, canvasError(canvasReasons["storage_unknown"])
			}
		}
		r.Batch.Status, r.Batch.Message = "running", ""
	default:
		return nil, batchError("批次操作无效")
	}
	r.Batch.Version++
	if err := s.storeDefinition(ctx, f); err != nil {
		return nil, err
	}
	canvasMu.Lock()
	state, loadErr = s.loadCanvasState(ctx, user.ID)
	if loadErr == nil {
		for i := range state.Jobs {
			j := &state.Jobs[i]
			if j.BatchID != r.Batch.ID || j.WorkflowID != f.Workflow.ID || canvasTerminal(*j) {
				continue
			}
			if req.Action == "resume" && (j.Phase == "attention" || j.Phase == "review") {
				j.Phase, j.Reason = "preparing", ""
				if canvasHasReceipt(j.Checkpoint) {
					j.Phase = "generating"
				}
				j.Revision++
			}
			j.Paused = !j.WriteGrants["exec_intent"] && r.Batch.Status != "running"
			if slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool { return i.RunID == j.ID && i.StopRequested }) {
				j.Paused = true
			}
		}
		loadErr = s.writeCanvasState(ctx, user.ID, state)
	}
	canvasMu.Unlock()
	if loadErr != nil {
		return nil, loadErr
	}
	s.watchVideoBatch(user, f.Workflow.ID)
	return copyBatch(r), nil
}
